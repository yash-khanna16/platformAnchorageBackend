// Sending through the connected number: what is due goes out by itself, the rest when the front desk
// taps it.
import pool from "../../db";
import { arrivalsBetween } from "./arrivals";
import { forgetTheOld, isQuiet, readChats } from "./chats";
import { companyNumbers } from "./phone";
import { findGuest, nextMessage, noteMessage, numberOf } from "./plan";
import { messageSettings } from "./settings";
import { Kind, writeMessage } from "./texts";
import { isConnected, NotSent, sendMessage } from "./whatsapp";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

type Outcome = { ok: true } | { ok: false; reason: "none" | "unclear" | "company" | "stopped" | "later" | "failed" };

// Written down before it is sent, so that two taps, or a tap and the clock, send it once.
export async function sendToGuest(booking_id: string, kind: Kind): Promise<Outcome> {
  if (!isConnected) return { ok: false, reason: "failed" };
  const [guest, companies, house] = await Promise.all([findGuest(booking_id), companyNumbers(), messageSettings()]);
  const to = numberOf(guest, companies);
  if ("problem" in to) return { ok: false, reason: to.problem };
  if ((await readChats([to.number])).get(to.number)?.stopped) return { ok: false, reason: "stopped" };
  const bookings = await noteMessage(guest, kind, "sending");
  if (bookings.length === 0) return { ok: true };

  try {
    const id = await sendMessage(to.number, writeMessage(kind, guest, house));
    await pool.query("UPDATE messages SET state = 'sent', wa_id = $3 WHERE booking_id = ANY($1) AND kind = $2", [bookings, kind, id]);
    return { ok: true };
  } catch (error) {
    const later = error instanceof NotSent && error.later;
    console.error(`A message (${kind}) did not go out${later ? " yet" : ""}:`, error instanceof NotSent ? error.message : error);
    // What surely did not go out is due again, everything else the front desk has to see.
    if (later) await pool.query("DELETE FROM messages WHERE booking_id = ANY($1) AND kind = $2", [bookings, kind]);
    else await pool.query("UPDATE messages SET state = 'failed' WHERE booking_id = ANY($1) AND kind = $2", [bookings, kind]);
    return { ok: false, reason: later ? "later" : "failed" };
  }
}

// The pick-up is at most eight hours before the arrival, and its message goes out an hour earlier.
export async function sendDueMessages(now = Date.now()): Promise<number> {
  const [guests, companies, { by_itself }] = await Promise.all([arrivalsBetween(now - 12 * HOUR, now + 10 * HOUR), companyNumbers(), messageSettings()]);
  const due = guests.flatMap((guest) => {
    const next = nextMessage(guest);
    const to = numberOf(guest, companies);
    return next?.from && next.from <= now && now < next.until && "number" in to ? [{ guest, kind: next.kind, number: to.number }] : [];
  });
  const chats = await readChats(due.map(({ number }) => number));
  let sent = 0;
  for (const { guest, kind, number } of due) {
    // The room was asked for by the front desk, with the tap on Arrived.
    if (kind !== "room" && (!by_itself || isQuiet(chats.get(number), now))) continue;
    if (chats.get(number)?.stopped) continue;
    try {
      if ((await sendToGuest(guest.booking_id, kind)).ok) sent += 1;
    } catch (error) {
      console.error(`A message (${kind}) failed:`, error);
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
  setInterval(() => forgetTheOld().catch((error) => console.error("Old messages could not be forgotten:", error)), 24 * HOUR);
  if (!isConnected) return;
  setInterval(lookForDueMessages, MINUTE);
  lookForDueMessages();
}
