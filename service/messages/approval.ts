// WhatsApp approves every text before the software may begin a chat with it.
//
// Not the message as staff write it, but each way it can read: with the line about the email ID and
// without it, with a car and before one is chosen. Each has a name of its own there. So a changed text
// is a new one, and the one from before goes out until it is approved.
import { createHash } from "crypto";
import pool from "../../db";
import { MINUTE } from "../ordering/hours";
import { APP } from "../ordering/mail";
import type { Arrival } from "./arrivals";
import { readings } from "./example";
import { about, Text } from "./originals";
import { messageSettings } from "./settings";
import { Live, Message, readTexts } from "./texts";
import { account, askAbout, isConnected, Template } from "./whatsapp";
import { House, write, Written } from "./write";

type State = "waiting" | "approved" | "refused";

const needsApproval = ({ at }: Text) => !about(at).email && !about(at).answer;

type Approval = { name: string; state: State; reason: string | null };
async function readApprovals(): Promise<Map<string, Pick<Approval, "state" | "reason">>> {
  const { rows }: { rows: Approval[] } = await pool.query("SELECT name, state, reason FROM message_approvals ORDER BY at");
  return new Map(rows.map((row) => [row.name, row]));
}

// ---- A text the way WhatsApp wants it

// The end of a guest's link is different for each guest, all other addresses are the same for everybody.
const PERSONAL = `${APP}/g/`;
const wordOf = (fillIn: string) => fillIn.toLowerCase().replace(/[^a-z]+/g, "_");

export function templateOf(kind: string, { pattern, values, button }: Written): Template {
  const personal = button?.link.startsWith(PERSONAL);
  const address = personal ? `${PERSONAL}{{1}}` : button?.link;
  const body = pattern.replace(/\{([^{}]*)\}/g, (_, fillIn) => `{{${wordOf(fillIn)}}}`);
  return {
    name: `${kind}_${createHash("sha256").update(JSON.stringify([body, button?.words, address])).digest("hex").slice(0, 10)}`,
    body,
    values: Object.fromEntries(Object.entries(values).map(([fillIn, value]) => [wordOf(fillIn), value])),
    button: button && { words: button.words, address: address as string, end: personal ? button.link.slice(PERSONAL.length) : null },
  };
}

const handedIn = ({ name, body, values, button }: Template) => ({
  name,
  language: "en",
  category: "UTILITY",
  parameter_format: "named",
  components: [
    {
      type: "BODY",
      text: body,
      ...(Object.keys(values).length > 0 && { example: { body_text_named_params: Object.entries(values).map(([param_name, example]) => ({ param_name, example })) } }),
    },
    ...(button ? [{ type: "BUTTONS", buttons: [{ type: "URL", text: button.words, url: button.address, ...(button.end && { example: [PERSONAL + button.end] }) }] }] : []),
  ],
});

const waysOf = (message: Message, house: House) => readings(message, house).map((written) => templateOf(message.kind, written));

// What goes out to a guest: the message as it is now, or else the last one that was approved.
export async function approvedFor(message: Message, guest: Arrival, house: House, now?: number): Promise<Template | null> {
  const approvals = await readApprovals();
  const texts = [{ text: message.text, button: message.button, house }, ...(message.live ? [message.live] : [])];
  const templates = texts.map((one) => templateOf(message.kind, write(one, guest, one.house, now)));
  return templates.find(({ name }) => approvals.get(name)?.state === "approved") ?? null;
}

// For the page Messages. Null: approved, or nothing to approve.
export async function approvalStates(messages: Message[], house: House): Promise<Map<string, { state: "waiting" | "refused"; reason: string | null; old: boolean }>> {
  const approvals = isConnected ? await readApprovals() : new Map();
  const states = new Map();
  for (const message of isConnected ? messages.filter(needsApproval) : []) {
    const ways = waysOf(message, house).map(({ name }) => approvals.get(name) ?? { state: "waiting", reason: null });
    const open = ways.find(({ state }) => state === "refused") ?? ways.find(({ state }) => state === "waiting");
    if (open) states.set(message.kind, { state: open.state, reason: open.reason, old: message.live !== null });
  }
  return states;
}

// ---- Handing in, and asking what became of it

const NOT_AS_IT_IS = 100; // something in the text is not allowed
const THERE_ALREADY = 2388024;
const MANY = 200; // WhatsApp keeps 250

const note = (name: string, state: State, reason: string | null = null) =>
  pool.query(
    `INSERT INTO message_approvals (name, state, reason) VALUES ($1, $2, $3)
     ON CONFLICT (name) DO UPDATE SET state = excluded.state, reason = excluded.reason, at = now() WHERE message_approvals.state <> excluded.state`,
    [name, state, reason]
  );

const STATES: Record<string, State> = { APPROVED: "approved", REJECTED: "refused", DISABLED: "refused" };
const readState = (status: unknown): State => STATES[String(status)] ?? "waiting"; // also a paused one, that ends by itself

async function handIn(template: Template) {
  const { said } = await askAbout(`${account}/message_templates`, "POST", handedIn(template));
  if (said?.id) return note(template.name, readState(said.status));
  const { code, error_subcode, error_user_msg, message } = said?.error ?? {};
  if (error_subcode === THERE_ALREADY) return note(template.name, "waiting");
  if (code === NOT_AS_IT_IS) return note(template.name, "refused", error_user_msg ?? message ?? null);
  throw new Error(`WhatsApp did not take the text ${template.name}: ${code ?? "no answer"}`); // the next round tries again
}

async function askWhatBecame() {
  let after = "";
  for (let page = 0; page < 10; page++) {
    const { said } = await askAbout(`${account}/message_templates?fields=name,status,rejected_reason&limit=100${after && `&after=${after}`}`, "GET");
    if (!Array.isArray(said?.data)) throw new Error(`WhatsApp does not say what became of the texts: ${said?.error?.code ?? "no answer"}`);
    for (const { name, status, rejected_reason } of said.data) {
      await pool.query("UPDATE message_approvals SET state = $2, reason = $3, at = now() WHERE name = $1 AND state <> $2", [
        name,
        readState(status),
        rejected_reason && rejected_reason !== "NONE" ? rejected_reason : null,
      ]);
    }
    after = said.paging?.next ? encodeURIComponent(said.paging.cursors?.after ?? "") : "";
    if (!after) return;
  }
}

async function removeUnused(used: Set<string>, all: string[]) {
  for (const name of all.filter((name) => !used.has(name)).slice(0, 50)) {
    const { said } = await askAbout(`${account}/message_templates?name=${name}`, "DELETE");
    if (said?.success) await pool.query("DELETE FROM message_approvals WHERE name = $1", [name]);
  }
}

async function lookAfterTexts() {
  const [messages, house] = await Promise.all([readTexts(), messageSettings()]);
  const own = messages.filter(needsApproval).map((message) => ({ message, ways: waysOf(message, house) }));
  const known = await readApprovals();
  const isOpen = own.some(({ ways }) => ways.some(({ name }) => (known.get(name)?.state ?? "waiting") === "waiting"));
  if (!isOpen) return;

  if (known.size > MANY) {
    const live = own.flatMap(({ message }) => (message.live ? waysOf({ ...message, ...message.live }, message.live.house) : []));
    await removeUnused(new Set([...own.flatMap(({ ways }) => ways), ...live].map(({ name }) => name)), [...known.keys()]);
  }
  for (const template of own.flatMap(({ ways }) => ways)) if (!known.has(template.name)) await handIn(template);
  await askWhatBecame();

  const now = await readApprovals();
  for (const { message, ways } of own) {
    if (ways.length === 0 || !ways.every(({ name }) => now.get(name)?.state === "approved")) continue;
    const { name, number, address } = house;
    const live: Live = { text: message.text, button: message.button, house: { name, number, address } };
    await pool.query(
      "INSERT INTO message_texts (kind, live) VALUES ($1, $2) ON CONFLICT (kind) DO UPDATE SET live = excluded.live WHERE message_texts.live IS DISTINCT FROM excluded.live",
      [message.kind, JSON.stringify(live)]
    );
  }
}

// After every change of a text, and every five minutes as long as something is open.
let looking: Promise<void> | null = null;
let again = false;
export function lookAfterApproval(): Promise<void> {
  if (!isConnected) return Promise.resolve();
  if (looking) {
    again = true; // changed meanwhile
    return looking;
  }
  looking = lookAfterTexts()
    .catch((error) => console.error("Texts could not be handed in:", error instanceof Error ? error.message : error))
    .then(() => {
      looking = null;
      if (!again) return;
      again = false;
      return lookAfterApproval();
    });
  return looking;
}
// WhatsApp did not take a text that was approved. So it is looked up, or handed in, once more.
export async function lookAgain({ name }: Template) {
  await pool.query("DELETE FROM message_approvals WHERE name = $1", [name]);
  lookAfterApproval();
}
export const startApproval = () => {
  setInterval(lookAfterApproval, 5 * MINUTE);
  lookAfterApproval();
};
