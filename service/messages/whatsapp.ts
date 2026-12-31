// WhatsApp itself: sending a message, and fetching a picture that a guest sent.
//
// This is the format of Meta's Cloud API. Companies that connect a number for others speak it too, so
// only the address and the key are different there. All of it stands in one setting of the server:
//   WHATSAPP={"url":"https://graph.facebook.com/v25.0","token":"…","account":"…","number_id":"…","word":"…","secret":"…"}
// Without it nothing is sent, and the front desk sends every message from its own WhatsApp.
//
// `word` is a long random one. It ends the address that WhatsApp calls, /api/whatsapp/<word>, and is the
// code word when that is entered. `secret` signs every call. It belongs to whoever's app is connected, so
// with another company's app there is none, and only the word shows that a call comes from WhatsApp.
import { createHmac, timingSafeEqual } from "crypto";
import http from "http";
import https from "https";

type Connection = { url: string; token: string; account: string; number_id: string; word: string; secret?: string };

function readConnection(): Connection | null {
  if (!process.env.WHATSAPP) return null;
  try {
    const given = JSON.parse(process.env.WHATSAPP);
    const missing = ["url", "token", "account", "number_id", "word"].filter((field) => !given[field]);
    if (missing.length === 0 && String(given.word).length >= 24) return given;
    if (missing.length === 0) missing.push("word of at least 24 signs");
    console.error(`WhatsApp is not connected, WHATSAPP has no ${missing.join(", ")}`);
  } catch {
    console.error("WhatsApp is not connected, WHATSAPP can't be read");
  }
  return null;
}
const connection = readConnection();
export const account = connection?.account;
export const isConnected = connection !== null && !process.env.TRIAL; // a release that is tested beside the live server sends nothing

// ---- Asking

const PATIENCE = 20 * 1000;

type Method = "GET" | "POST" | "DELETE";
function ask(url: string, method: Method, body?: object): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const request = (url.startsWith("http:") ? http : https).request(
      url,
      { method, headers: { Authorization: `Bearer ${connection?.token}`, ...(body && { "Content-Type": "application/json" }) } },
      (response) => {
        const parts: Uint8Array[] = [];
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

export async function askAbout(path: string, method: Method, body?: object) {
  if (!connection || !isConnected) throw new Error("WhatsApp is not connected");
  const answer = await ask(`${connection.url}/${path}`, method, body);
  return { status: answer.status, said: read(answer.body) };
}

// `later`: it surely did not go out, and the same can go out in a minute.
export class NotSent extends Error {
  constructor(readonly later: boolean, why: string, readonly code?: number) {
    super(why);
  }
}
const BALANCE = 131042; // nothing is left to pay with
const NOT_OUR_DAY = [0, 3, 10, 190, 200, 368, 131005, 131031, 131045, 133010]; // the key or the account
const COME_BACK = [4, 80007, 130429, 131016, 131056, 131057]; // busy, or closed for a moment
export const TEXT_IS_GONE = [132001, 132015, 132016]; // it was approved once, and somebody took it away or WhatsApp paused it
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
  const later = answer.status >= 500 || answer.status === 429 || [...COME_BACK, ...TEXT_IS_GONE].includes(code);
  throw new NotSent(later, `${answer.status} ${code ?? ""}`.trim(), code);
}

// ---- What can be sent

// A text that WhatsApp has approved, see approval.ts. Only such a one can begin a chat.
export type Template = {
  name: string;
  body: string;
  values: Record<string, string>; // what is filled in for one guest
  button: { words: string; address: string; end: string | null } | null; // the end of the address, where it is a guest's own
};
export const sendTemplate = (to: string, { name, values, button }: Template) =>
  send(to, {
    type: "template",
    template: {
      name,
      language: { code: "en" },
      components: [
        ...(Object.keys(values).length > 0 ? [{ type: "body", parameters: Object.entries(values).map(([parameter_name, text]) => ({ type: "text", parameter_name, text })) }] : []),
        ...(button?.end ? [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: button.end }] }] : []),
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

// A picture from the chat. WhatsApp first says where it is. A company in between keeps that address to
// itself and hands the picture out under its own.
const LARGEST = 25 * 1024 * 1024;
export async function fetchPicture(id: string): Promise<{ file: Buffer; type: string }> {
  const where = await ask(`${connection?.url}/${id}`, "GET");
  const { url, mime_type, file_size } = read(where.body) ?? {};
  if (!url || file_size > LARGEST) throw new Error(`WhatsApp does not give the picture out: ${where.status}, ${file_size} bytes`);
  const direct = connection?.url.startsWith("https://graph.facebook.com/");
  const { status, body } = await ask(direct ? url : `${connection?.url}/${id}/content`, "GET");
  if (status !== 200 || body.length === 0) throw new Error(`WhatsApp does not give the picture out: ${status}`);
  return { file: body, type: mime_type };
}

// ---- What comes in

const same = (given: unknown, right: string) => {
  const [a, b] = [String(given ?? ""), right].map((text) => new TextEncoder().encode(text));
  return a.length === b.length && timingSafeEqual(a, b);
};

// Asked once, when the number is connected.
export const isOurWord = (word: unknown) => connection !== null && same(word, connection.word);

export function isFromWhatsApp(body: string, word: unknown, signature: unknown): boolean {
  if (!connection) return false;
  if (!connection.secret) return isOurWord(word);
  return same(signature, `sha256=${createHmac("sha256", connection.secret).update(body).digest("hex")}`);
}

export const isOurAccount = (id: unknown) => connection !== null && id === connection.account;
export const isOurNumber = (number_id: unknown) => connection !== null && number_id === connection.number_id;
