// The page Messages in the staff app: every message, and everything it can be put together from.
import pool from "../../db";
import { getCompanyNames } from "../../models/analyticsmodel";
import { mergeCompanies } from "../companynames";
import { approvalStates } from "./approval";
import { CASES, Case, madeUpGuest, preview } from "./example";
import { about, CONDITIONS, FILL_INS, LINES, MOMENTS, Moment, OPENS, ORIGINALS } from "./originals";
import { messageSettings } from "./settings";
import { isOwn, problemsWith, readMessage, readTexts } from "./texts";
import { isConnected, trouble } from "./whatsapp";
import { write } from "./write";

// To pick from, for the condition "Company is …".
async function companies(): Promise<string[]> {
  const [{ rows }, names] = await Promise.all([
    pool.query(
      `SELECT trim(guest_company) AS company, count(*)::int AS bookings, 0 AS nights
       FROM (SELECT guest_company, checkin FROM bookings UNION ALL SELECT guest_company, checkin FROM logs) s
       WHERE checkin > now() - interval '1 year' AND trim(guest_company) <> '' GROUP BY 1`
    ),
    getCompanyNames(),
  ]);
  return mergeCompanies(rows, names.rows).flatMap(({ company }) => company || []);
}

export async function readMessagesPage() {
  const [messages, settings, companyList] = await Promise.all([readTexts(), messageSettings(), companies()]);
  const states = await approvalStates(messages, settings);
  const example = write({ text: Object.keys(FILL_INS).map((word) => `{${word}}`).join("\n"), button: null }, madeUpGuest("after_arrival", ["email_known"]), settings).values;
  const { name, number, address } = settings;
  return {
    connected: isConnected,
    trouble,
    settings,
    messages: messages.map(({ live, ...message }) => ({
      ...message,
      own: isOwn(message.kind),
      stays: !isOwn(message.kind) && Boolean(about(ORIGINALS[message.kind].at).stays),
      original: ORIGINALS[message.kind] ?? null,
      approval: states.get(message.kind) ?? null,
    })),
    moments: Object.keys(MOMENTS).map((at) => ({ at, ...about(at as Moment) })),
    fill_ins: Object.entries(FILL_INS).map(([word, label]) => ({ word, label, example: { ...example, house: name, number, address }[word] ?? "" })),
    lines: Object.entries(LINES).map(([word, label]) => ({ word, label })),
    conditions: Object.entries(CONDITIONS).map(([what, one]) => ({ what, value: null, ...one })),
    opens: Object.entries(OPENS).map(([opens, { words, button }]) => ({ opens, words, button })),
    companies: companyList,
  };
}

// While somebody writes: how a guest would read it, and what is wrong with it.
export async function tryText(kind: string, given: any, cases: unknown) {
  const [message, settings] = [readMessage(kind, given), await messageSettings()];
  const chosen = (Array.isArray(cases) ? cases : []).filter((one): one is Case => Object.keys(CASES).includes(one));
  const { text, button, cases: others } = preview(message, settings, chosen);
  return { problems: problemsWith(message, settings), text, button, cases: others };
}
