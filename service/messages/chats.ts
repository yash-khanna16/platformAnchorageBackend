// The front desk and the software write in the same chat. As soon as somebody at the desk types there,
// the software waits until some time after their last message.
import pool from "../../db";
import { MINUTE } from "../ordering/hours";
import { guestsWith } from "./arrivals";
import { messageSettings } from "./settings";

export type Chat = { phone: string; quiet_until: Date | null; off_until: Date | null; stopped: boolean };

export async function readChats(numbers: string[]): Promise<Map<string, Chat>> {
  const { rows }: { rows: Chat[] } = await pool.query("SELECT * FROM chats WHERE phone = ANY($1)", [numbers]);
  return new Map(rows.map((chat) => [chat.phone, chat]));
}

export const isQuiet = (chat: Chat | undefined, at = Date.now()) => Boolean(chat?.quiet_until && chat.quiet_until.getTime() > at);
export const isOff = (chat: Chat | undefined, at = Date.now()) => Boolean(chat?.off_until && chat.off_until.getTime() > at);

// WhatsApp tells us about every message from the desk's phone, also to people who are no guests.
// Nothing is kept about those.
export async function deskWrote(number: string, at: number) {
  const until = at + (await messageSettings()).quiet * MINUTE;
  if (until < Date.now() || (await guestsWith(number)).length === 0) return;
  await pool.query(
    `INSERT INTO chats (phone, quiet_until) VALUES ($1, $2)
     ON CONFLICT (phone) DO UPDATE SET quiet_until = greatest(chats.quiet_until, excluded.quiet_until)`,
    [number, new Date(until)]
  );
}

// "Keep quiet" is for the whole stay, "Start now" ends it and any other quiet.
export const keepQuiet = (number: string, until: Date) =>
  pool.query("INSERT INTO chats (phone, off_until) VALUES ($1, $2) ON CONFLICT (phone) DO UPDATE SET off_until = excluded.off_until", [number, until]);
export const startAgain = (number: string) => pool.query("UPDATE chats SET off_until = NULL, quiet_until = now() WHERE phone = $1", [number]);

export async function setStopped(number: string, stopped: boolean) {
  await pool.query("INSERT INTO chats (phone, stopped) VALUES ($1, $2) ON CONFLICT (phone) DO UPDATE SET stopped = excluded.stopped", [number, stopped]);
}

// Once a day. Who wrote STOP is kept, everything else only as long as somebody could ask about it.
export async function forgetTheOld() {
  await pool.query("DELETE FROM chats WHERE NOT stopped AND coalesce(greatest(quiet_until, off_until), '-infinity') < now() - interval '1 day'");
  await pool.query("DELETE FROM messages WHERE at < now() - interval '6 months'");
  await pool.query(
    `DELETE FROM arrivals a WHERE greatest(booked_at, checked_in_at, photo_refused_at, arrived_at) < now() - interval '6 months'
       AND NOT EXISTS (SELECT 1 FROM bookings WHERE booking_id = a.booking_id)`
  );
}
