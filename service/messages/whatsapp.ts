// WhatsApp itself: sending a message, and fetching a picture that a guest sent.
//
// This is the format of Meta's Cloud API. Companies that connect a number for others speak it too, so
// only the address and the key are different there. All of it stands in one setting of the server:
//   WHATSAPP={"url":"https://graph.facebook.com/v24.0","token":"…","number_id":"…","secret":"…","verify":"…"}
// Without it nothing is sent, and the front desk sends every message from its own WhatsApp.
import { createHmac, timingSafeEqual } from "crypto";
import http from "http";
import https from "https";
import type { Message } from "./texts";

type Connection = { url: string; token: string; number_id: string; secret: string; verify: string };

function readConnection(): Connection | null {
  if (!process.env.WHATSAPP) return null;
  try {
    const given = JSON.parse(process.env.WHATSAPP);
    const missing = ["url", "token", "number_id", "secret", "verify"].filter((field) => !given[field]);
    if (missing.length === 0) return given;
    console.error(`WhatsApp is not connected, WHATSAPP has no ${missing.join(", ")}`);
  } catch {
    console.error("WhatsApp is not connected, WHATSAPP can't be read");
  }
  return null;
}
const connection = readConnection();
export const isConnected = connection !== null && !process.env.TRIAL; // a release that is tested beside the live server sends nothing

// ---- Asking

const PATIENCE = 20 * 1000;

function ask(url: string, method: "GET" | "POST", body?: object): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const request = (url.startsWith("http:") ? http : https).request(
      url,
      { method, headers: { Authorization: `Bearer ${connection?.token}`, ...(body && { "Content-Type": "application/json" }) } },
      (response) => {
        const parts: Buffer[] = [];
        response.on("data", (part) => parts.push(part));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(parts) }));
        response.on("error", reject);
      }
    );
    const timer = setTimeout(() => request.destroy(new Error("no answer from WhatsApp")), PATIENCE);
    request.on("close", () => clearTimeout(timer));
    request.on("error", reject);
    request.end(body && JSON.stringify(body));
  });
}

const read = (body: Buffer) => {
  try {
    return JSON.parse(body.toString());
  } catch {
    return null;
  }
};

// Used by scripts/whatsapp-texts.js, which hands our texts in for approval.
export async function askAbout(path: string, method: "GET" | "POST", body?: object) {
  if (!connection) throw new Error("WhatsApp is not connected");
  const answer = await ask(`${connection.url}/${path}`, method, body);
  return { status: answer.status, said: read(answer.body) };
}

// `later`: it surely did not go out, and the same can go out in a minute.
export class NotSent extends Error {
  constructor(readonly later: boolean, why: string) {
    super(why);
  }
}
const BALANCE = 131042; // nothing is left to pay with
const NOT_OUR_DAY = [0, 3, 10, 190, 200, 368, 131005, 131031, 131045, 133010]; // the key or the account
const COME_BACK = [4, 80007, 130429, 131016, 131056, 131057]; // busy, or closed for a moment
const NOT_REACHED = ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH"];

// What stops all messages, until one goes out again. The page Arrivals says so.
export let trouble: "balance" | "connection" | null = null;
export function noteTrouble(code: number | undefined) {
  if (code === BALANCE) trouble = "balance";
  else if (code !== undefined && NOT_OUR_DAY.includes(code)) trouble = "connection";
}

// Gives back WhatsApp's own name for the message.
async function send(to: string, content: object): Promise<string> {
  if (!connection || !isConnected) throw new NotSent(false, "WhatsApp is not connected");
  const answer = await ask(`${connection.url}/${connection.number_id}/messages`, "POST", {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    ...content,
  }).catch((error) => {
    // Without an answer nobody knows whether it went out. Better a message too few than the same one twice.
    throw new NotSent(NOT_REACHED.includes(error.code), error.code ?? error.message);
  });
  const said = read(answer.body);
  const id = said?.messages?.[0]?.id;
  if (id) {
    trouble = null;
    return id;
  }
  const code = said?.error?.code;
  noteTrouble(code);
  throw new NotSent(answer.status >= 500 || answer.status === 429 || COME_BACK.includes(code), `${answer.status} ${code ?? ""}`.trim());
}

// ---- What can be sent

// A text that Meta has approved. Only such a one can start a chat.
export const sendMessage = (to: string, { template, values, button }: Message) =>
  send(to, {
    type: "template",
    template: {
      name: template,
      language: { code: "en" },
      components: [
        { type: "body", parameters: Object.entries(values).map(([parameter_name, text]) => ({ type: "text", parameter_name, text })) },
        ...(button ? [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: button.link.split("/").pop() }] }] : []),
      ],
    },
  });

// Answers. They are possible for a day after the guest has written.
export const answerWithText = (to: string, body: string) => send(to, { type: "text", text: { body } });
export const answerWithLink = (to: string, text: string, words: string, url: string) =>
  send(to, { type: "interactive", interactive: { type: "cta_url", body: { text }, action: { name: "cta_url", parameters: { display_text: words, url } } } });
export const askWithButtons = (to: string, text: string, buttons: Record<string, string>) =>
  send(to, {
    type: "interactive",
    interactive: { type: "button", body: { text }, action: { buttons: Object.entries(buttons).map(([id, title]) => ({ type: "reply", reply: { id, title } })) } },
  });

// A picture from the chat. WhatsApp first says where it is.
const LARGEST = 25 * 1024 * 1024;
export async function fetchPicture(id: string): Promise<{ file: Buffer; type: string }> {
  const where = await ask(`${connection?.url}/${id}`, "GET");
  const { url, mime_type, file_size } = read(where.body) ?? {};
  if (!url || file_size > LARGEST) throw new Error(`WhatsApp does not give the picture out: ${where.status}, ${file_size} bytes`);
  const { status, body } = await ask(url, "GET");
  if (status !== 200 || body.length === 0) throw new Error(`WhatsApp does not give the picture out: ${status}`);
  return { file: body, type: mime_type };
}

// ---- What comes in

// Everything that WhatsApp tells us is signed.
export function isFromWhatsApp(body: Buffer, signature: unknown): boolean {
  if (!connection || typeof signature !== "string") return false;
  const right = Buffer.from(`sha256=${createHmac("sha256", connection.secret).update(body).digest("hex")}`);
  const given = Buffer.from(signature);
  return given.length === right.length && timingSafeEqual(given, right);
}

// Asked once, when the number is connected.
export const isOurWord = (word: unknown) => connection !== null && word === connection.verify;
export const isOurNumber = (number_id: unknown) => connection !== null && number_id === connection.number_id;
