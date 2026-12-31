// Sending: what is due goes out by itself, the rest when the front desk taps it.
import pool from "../../db";
import { DAY, MINUTE } from "../ordering/hours";
import { isRealEmail, sendAsEmail, whyNotSent } from "../ordering/mail";
import { approvedFor, lookAgain, startApproval } from "./approval";
import { Arrival, readGuests } from "./arrivals";
import { forgetTheOld, isOff, isQuiet, readChats } from "./chats";
import { about } from "./originals";
import { companyNumbers } from "./phone";
import { findGuest, findMessage, noteMessage, numberOf, Planned, planFor, refuseIfSenseless, whoLeftAndGets } from "./plan";
import { messageSettings } from "./settings";
import { Message, readTexts } from "./texts";
import { saidAbout } from "./trips";
import { isConnected, NotSent, sendTemplate, TEXT_IS_GONE } from "./whatsapp";
import { mapOf, write } from "./write";

const HOUR = 60 * MINUTE;

type Outcome = { ok: true } | { ok: false; reason: "none" | "unclear" | "company" | "stopped" | "waiting" | "later" | "failed" };

// Written down before it is sent, so that two taps, or a tap and the clock, send it once. `seen` is the
// last one of its kind that whoever sends it knows of.
export async function sendToGuest(booking_id: string, kind: string, seen: string | null, by: "desk" | "clock" = "desk"): Promise<Outcome> {
  const [guest, message] = await Promise.all([findGuest(booking_id), findMessage(kind)]);
  refuseIfSenseless(message, guest);
  if (about(message.at).email) return sendMail(guest, message, seen);
  if (!isConnected) return { ok: false, reason: "failed" };
  const to = numberOf(guest, await companyNumbers());
  if ("problem" in to) return { ok: false, reason: to.problem };
  if ((await readChats([to.number])).get(to.number)?.stopped) return { ok: false, reason: "stopped" };
  const template = await approvedFor(message, guest, await messageSettings());
  if (!template) return { ok: false, reason: "waiting" };
  const bookings = await noteMessage(guest, message, "sending", seen);
  if (bookings.length === 0) return { ok: true };

  try {
    const id = await sendTemplate(to.number, template);
    await pool.query("UPDATE messages SET state = 'sent', wa_id = $3 WHERE booking_id = ANY($1) AND kind = $2", [bookings, kind, id]);
    return { ok: true };
  } catch (error) {
    const later = error instanceof NotSent && error.later;
    console.error(`A message (${kind}) did not go out${later ? " yet" : ""}:`, error instanceof NotSent ? error.message : error);
    // What surely did not go out is due again in the next round. Everything else the front desk has to see.
    if (later && by === "clock") await pool.query("DELETE FROM messages WHERE booking_id = ANY($1) AND kind = $2", [bookings, kind]);
    else await pool.query("UPDATE messages SET state = 'failed' WHERE booking_id = ANY($1) AND kind = $2", [bookings, kind]);
    if (error instanceof NotSent && TEXT_IS_GONE.includes(error.code ?? 0)) await lookAgain(template);
    return { ok: false, reason: later ? "later" : "failed" };
  }
}

// ---- By email

async function letter(guest: Arrival, message: Message, subject: string) {
  const house = await messageSettings();
  await sendAsEmail(guest.email, { subject, ...write(message, guest, house), address: house.address, map: mapOf(house) });
}

// What could not be delivered, because the guest's number is not on WhatsApp.
export async function sendAsEmailInstead(booking_id: string, kind: string) {
  const [guest, message, { name }] = await Promise.all([findGuest(booking_id), findMessage(kind), messageSettings()]);
  if (!isRealEmail(guest.email)) return;
  await letter(guest, message, `Your stay at ${name}`);
  await pool.query("UPDATE messages SET state = 'by_email' WHERE booking_id = $1 AND kind = $2", [booking_id, kind]);
}

async function sendMail(guest: Arrival, message: Message, seen: string | null): Promise<Outcome> {
  if (!isRealEmail(guest.email)) return { ok: false, reason: "none" };
  if ((await noteMessage(guest, message, "sending", seen)).length === 0) return { ok: true };
  let state = "sent";
  try {
    await letter(guest, message, message.subject);
  } catch (error) {
    console.error(`An email (${message.kind}) did not go out:`, whyNotSent(error));
    state = "failed";
  }
  await pool.query("UPDATE messages SET state = $3 WHERE booking_id = $1 AND kind = $2", [guest.booking_id, message.kind, state]);
  return state === "sent" ? { ok: true } : { ok: false, reason: "failed" };
}

// The booking confirmation goes out as soon as the email ID is known: typed in with the booking, filled in
// later, or sent by the guest in WhatsApp. Never throws, the booking is saved in any case.
export async function emailIsKnown(booking_id: string) {
  try {
    const [guest, all, settings] = await Promise.all([findGuest(booking_id), readTexts(), messageSettings()]);
    for (const { kind, by_itself } of planFor(guest, all, settings)) {
      if (by_itself && about(all.find((one) => one.kind === kind)!.at).email) await sendToGuest(booking_id, kind, guest.sent[kind]?.at ?? null);
    }
  } catch (error) {
    console.error("A booking confirmation did not go out:", whyNotSent(error));
  }
}

// ---- By itself

// A trip is often typed in and put right a minute later. So what a message says about the car goes out by
// itself only when it has stood there for a while.
const STEADY = 5 * MINUTE;
const trips = new Map<string, { said: string; since: number }>();
function watchTrips(guests: Arrival[], now: number) {
  const coming = new Set(guests.filter(({ trip }) => trip).map(({ booking_id }) => booking_id));
  for (const booking_id of trips.keys()) if (!coming.has(booking_id)) trips.delete(booking_id);
  for (const { booking_id, trip } of guests) {
    const said = trip && JSON.stringify(saidAbout(trip));
    if (said && trips.get(booking_id)?.said !== said) trips.set(booking_id, { said, since: now });
  }
}
const isSteady = ({ booking_id }: Arrival, now: number) => now - (trips.get(booking_id)?.since ?? now) >= STEADY;

// One message for each guest and round, so that they come one after the other.
export async function sendDueMessages(now = Date.now()): Promise<number> {
  const [all, companies, settings] = await Promise.all([readTexts(), companyNumbers(), messageSettings()]);
  const guests = await readGuests(now);
  watchTrips(guests, now);
  if (!settings.by_itself) return 0;
  guests.push(...(await whoLeftAndGets(all.filter(({ by_itself }) => by_itself), now, now, now)));
  const chats = await readChats(guests.flatMap((guest) => { const to = numberOf(guest, companies); return "number" in to ? [to.number] : []; }));

  let sent = 0;
  for (const guest of guests) {
    const to = numberOf(guest, companies);
    const chat = "number" in to ? chats.get(to.number) : undefined;
    if ("problem" in to || chat?.stopped || isOff(chat, now)) continue;
    const isDue = ({ kind, from, waits, by_itself }: Planned) => {
      const { at } = all.find((one) => one.kind === kind)!;
      if (!by_itself || waits || from > now || about(at).email) return false;
      // The room was asked for by the front desk, with the tap on Arrived.
      if (at !== "arrived" && isQuiet(chat, now)) return false;
      if (about(at).car) return isSteady(guest, now);
      // What is long overdue looks odd when it comes by itself. The front desk still can send it.
      return now - Math.max(from, chat?.quiet_until?.getTime() ?? 0) < HOUR;
    };
    const due = planFor(guest, all, settings, now).find(isDue);
    if (!due) continue;
    try {
      if ((await sendToGuest(guest.booking_id, due.kind, guest.sent[due.kind]?.at ?? null, "clock")).ok) sent += 1;
    } catch (error) {
      console.error(`A message (${due.kind}) failed:`, error);
    }
  }
  return sent;
}

// A slow line must not start a second round beside the first, and one that never ends must not stop all others.
let since = 0;
export async function lookForDueMessages() {
  if (!isConnected || Date.now() - since < 10 * MINUTE) return;
  since = Date.now();
  await sendDueMessages().catch((error) => console.error("Messages failed:", error));
  since = 0;
}

export function startMessages() {
  setInterval(() => forgetTheOld().catch((error) => console.error("Old messages could not be forgotten:", error)), DAY);
  if (!isConnected) return;
  startApproval();
  setInterval(lookForDueMessages, MINUTE);
  lookForDueMessages();
}
