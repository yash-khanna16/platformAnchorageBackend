// The messages as staff want them. What they change on the page Messages counts from the next message
// on; only WhatsApp has to approve a new text first (see approval.ts).
//
// A few things stay as they are whatever somebody writes: nobody is asked for an ID in the chat, no
// room is named before the guest is here, and the page says so before anything is saved.
import { isDeepStrictEqual } from "util";
import pool from "../../db";
import { BadInput } from "../ordering/errors";
import { madeUpGuest } from "./example";
import { about, CONDITIONS, Condition, FILL_INS, LINES, MOMENTS, Moment, OPENS, ORIGINALS, Text, What } from "./originals";
import { messageSettings } from "./settings";
import { House, write } from "./write";

export type Live = Pick<Text, "text" | "button"> & { house: House };
export type Message = Text & { kind: string; on: boolean; live: Live | null };

export const isOwn = (kind: string) => !Object.keys(ORIGINALS).includes(kind);
const GROUPS = ["before", "here", "writes"];

// The way they stand on the page: by group, those that came with the software first.
export async function readTexts(): Promise<Message[]> {
  const { rows }: { rows: { kind: string; is_on: boolean; data: Text | null; live: Live | null }[] } = await pool.query(
    "SELECT kind, is_on, data, live FROM message_texts ORDER BY created_at, kind"
  );
  const saved = new Map(rows.map((row) => [row.kind, row]));
  const kinds = [...Object.keys(ORIGINALS), ...[...saved.keys()].filter(isOwn)];
  return kinds
    .flatMap((kind) => {
      const row = saved.get(kind);
      const text = row?.data ?? ORIGINALS[kind];
      return text ? [{ ...text, kind, on: row?.is_on ?? true, live: row?.live ?? null }] : [];
    })
    .sort((a, b) => GROUPS.indexOf(about(a.at).group) - GROUPS.indexOf(about(b.at).group));
}

// ---- Checking

// Where a sentence asks for the ID itself. "Your email ID" is fine.
const ID = /\ba+dh?a+r|passport|licen[cs]e|(?<!mail[\s-]{0,2})\bids?\b/i;
const SEND = /\b(send|share|upload|attach|forward|submit)/i;
const LONGEST = { chat: 1000, email: 4000 }; // WhatsApp takes 1,024 signs with everything filled in
const LONGEST_BUTTON = 25;

function problemWithTime({ at, n, unit, clock }: Text): string | null {
  if (!about(at).timed) return null;
  if (!(n >= 1 && n <= 999)) return "Please type a number from 1 to 999.";
  if (unit === "days" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) return "Please choose at what time it goes out.";
  return null;
}

function problemWithCondition({ what, is, value }: Condition, at: Moment): string | null {
  const { words, value: typed, answers }: { words: string; value?: string; answers: object } = CONDITIONS[what];
  if (!Object.keys(answers).includes(is)) return `Please choose again: ${words}.`;
  if (what === "room" && !about(at).here) return "The room can still change before the guest arrives. So it can only count in messages after Arrived.";
  if (typed === "times" && !/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(value)) return `Please choose both times: ${words}.`;
  if (typed === "number" && !/^[1-9]\d{0,2}$/.test(value)) return `Please type a number: ${words}.`;
  if ((typed === "text" || typed === "rooms") && !value) return `Please type something here: ${words}.`;
  return null;
}

function problemWithWords(message: Text, house: House): string | null {
  const { at, text } = message;
  const { here, email, answer } = about(at);
  const known = [...Object.keys(FILL_INS), ...Object.keys(LINES)];

  const wrong = [...text.matchAll(/\{([^{}]*)\}/g)].map(([, word]) => word).find((word) => !known.includes(word));
  if (wrong !== undefined) return `We don't know {${wrong}}. Please pick it from Insert.`;
  if (/[{}]/.test(text.replace(/\{[^{}]*\}/g, ""))) return "A bracket is missing or too many. Please pick the word from Insert.";
  const lines = text.split("\n");
  const inside = lines.map((line) => line.replace(/^\s*\{only [^{}]*\}/, "")).find((line) => /\{only /.test(line));
  if (inside !== undefined) return "“Only for some guests” belongs at the beginning of a line.";
  if (!here && lines.some((line) => /\{room\}/.test(line))) return "The room can still change before the guest arrives. So it can only stand in messages after Arrived.";
  if (!email && text.split(/[\n.!?]/).some((part) => ID.test(part) && SEND.test(part))) return "WhatsApp doesn't allow asking for an ID in the chat. Use the button “Check in”.";
  if (text.replace(/\{[^{}]*\}/g, "").replace(/\s/g, "").length < 10) return "Please write a text.";
  if (!email && !answer && /^\{|\}$/.test(text.replace(/\{only [^{}]*\}\s*/g, "").trim())) return "WhatsApp wants a word of your own at the beginning and at the end of a text.";
  const longest = email ? LONGEST.email : LONGEST.chat;
  if (write(message, madeUpGuest(at), house).text.length > longest) return `The text is too long. ${email ? "At" : "WhatsApp takes at"} most ${longest.toLocaleString("en-IN")} signs.`;
  return null;
}

function problemWithButton({ at, button }: Text): string | null {
  if (!button) return null;
  if (about(at).email || about(at).answer) return "This message has no button.";
  if (!button.words) return "Please write what stands on the button.";
  if (button.words.length > LONGEST_BUTTON) return `At most ${LONGEST_BUTTON} signs fit on the button.`;
  if (button.opens === "page" && !/^https:\/\/[^\s{}]+\.[^\s{}]+$/.test(button.link)) return "Please paste the whole address of the page, beginning with https://";
  return null;
}

// What is wrong with a message, in words for the person who writes it, for each box of the page.
export type Problems = Partial<Record<"name" | "when" | "who" | "subject" | "text" | "button", string>>;
export function problemsWith(message: Text, house: House): Problems {
  const { name, at, who, subject } = message;
  const all = {
    name: name ? null : "Please give the message a name.",
    when: problemWithTime(message),
    who: who.map((condition) => problemWithCondition(condition, at)).find(Boolean),
    subject: about(at).email && !subject ? "Please write a subject." : null,
    text: problemWithWords(message, house),
    button: problemWithButton(message),
  };
  return Object.fromEntries(Object.entries(all).filter(([, words]) => words));
}

// ---- Saving

const typed = (given: unknown, most: number) => (typeof given === "string" ? given.replace(/\r\n?/g, "\n").trim().slice(0, most) : "");

// Only what a message is made of. The page can't leave out anything or bring more along.
export function readMessage(kind: string, given: any): Text {
  const original = ORIGINALS[kind];
  const at: Moment = given?.at;
  if (!Object.keys(MOMENTS).includes(at)) throw new BadInput("Please choose when it goes out.");
  if (about(at).alone ? original?.at !== at : original && about(original.at).stays && original.at !== at) throw new BadInput("This message can't go out at another moment.");
  const who = Array.isArray(given.who) ? given.who : [];
  if (who.length > 3 || new Set(who.map((one: any) => one?.what)).size < who.length) throw new BadInput("Please use every condition once, and at most three.");
  if (who.some((one: any) => !Object.keys(CONDITIONS).includes(one?.what))) throw new BadInput("This condition is not known.");
  const button = given.button && Object.keys(OPENS).includes(given.button.opens) ? given.button : null;
  const unit = ["minutes", "hours", "days"].includes(given.unit) ? given.unit : "hours";
  return {
    name: typed(given.name, 60).replace(/\s+/g, " "),
    at,
    n: Number.isInteger(given.n) ? given.n : 1,
    unit,
    clock: typed(given.clock, 5) || "18:00",
    by_itself: given.by_itself === true && !about(at).by_hand,
    who: who.map((one: any): Condition => ({ what: one.what as What, is: typed(one.is, 20), value: typed(one.value, 200).replace(/\s+/g, " ") })),
    subject: about(at).email ? typed(given.subject, 150).replace(/\s+/g, " ") : "",
    text: typed(given.text, 5000),
    button: button && { opens: button.opens, words: typed(button.words, 60).replace(/\s+/g, " "), link: button.opens === "page" ? typed(button.link, 500) : "" },
  };
}

// A new one gets its name from the page. So the same tap once more, on a bad line, saves it once.
const OWN = /^own_[a-z0-9]{6,20}$/;
export function kindOf(given: unknown): string {
  if (typeof given === "string" && (!isOwn(given) || OWN.test(given))) return given;
  throw new BadInput("This message is not known.");
}

export async function saveText(kind: string, given: any): Promise<{ ok: true } | { ok: false; problems: Problems }> {
  const text = readMessage(kind, given);
  const problems = problemsWith(text, await messageSettings());
  if (Object.keys(problems).length > 0) return { ok: false, problems };
  const data = isDeepStrictEqual(text, ORIGINALS[kind]) ? null : text;
  await pool.query(
    `INSERT INTO message_texts (kind, data, is_on) VALUES ($1, $2, $3)
     ON CONFLICT (kind) DO UPDATE SET data = excluded.data, is_on = excluded.is_on, modified_at = now()`,
    [kind, data && JSON.stringify(data), given.on !== false]
  );
  return { ok: true };
}

export async function switchText(kind: string, on: boolean) {
  const { rowCount } = await pool.query("UPDATE message_texts SET is_on = $2, modified_at = now() WHERE kind = $1", [kind, on]);
  if (!rowCount && isOwn(kind)) throw new BadInput("This message is not there any more. Please reload the page.");
  if (!rowCount) await pool.query("INSERT INTO message_texts (kind, is_on) VALUES ($1, $2) ON CONFLICT (kind) DO UPDATE SET is_on = excluded.is_on", [kind, on]);
}

export async function deleteText(kind: string) {
  if (!isOwn(kind)) throw new BadInput("This message comes with the software. You can switch it off.");
  await pool.query("DELETE FROM message_texts WHERE kind = $1", [kind]);
}
