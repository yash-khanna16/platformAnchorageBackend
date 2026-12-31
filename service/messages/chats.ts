// The front desk and the software write in the same chat. As soon as somebody at the desk types there,
// the software waits until half an hour after their last message.
import pool from "../../db";
import { guestsWith } from "./arrivals";

const MINUTE = 60 * 1000;
export const QUIET = 30 * MINUTE;

export type Chat = { phone: string; quiet_until: Date | null; stopped: boolean };

export async function readChats(numbers: string[]): Promise<Map<string, Chat>> {
  const { rows }: { rows: Chat[] } = await pool.query("SELECT * FROM chats WHERE phone = ANY($1)", [numbers]);
  return new Map(rows.map((chat) => [chat.phone, chat]));
}

export const isQuiet = (chat: Chat | undefined, at = Date.now()) => Boolean(chat?.quiet_until && chat.quiet_until.getTime() > at);

// WhatsApp tells us about every message from the desk's phone, also to people who are no guests.
// Nothing is kept about those.
export async function deskWrote(number: string, at: number) {
  if (at + QUIET < Date.now() || (await guestsWith(number)).length === 0) return;
  await pool.query(
    `INSERT INTO chats (phone, quiet_until) VALUES ($1, $2)
     ON CONFLICT (phone) DO UPDATE SET quiet_until = greatest(chats.quiet_until, excluded.quiet_until)`,
    [number, new Date(at + QUIET)]
  );
}

// "Keep quiet" is for this stay, "Start now" ends it. Null: the software may write again.
export async function setQuiet(number: string, until: Date | null) {
  await pool.query("INSERT INTO chats (phone, quiet_until) VALUES ($1, $2) ON CONFLICT (phone) DO UPDATE SET quiet_until = excluded.quiet_until", [number, until]);
}

export async function setStopped(number: string, stopped: boolean) {
  await pool.query("INSERT INTO chats (phone, stopped) VALUES ($1, $2) ON CONFLICT (phone) DO UPDATE SET stopped = excluded.stopped", [number, stopped]);
}

// Once a day. Who wrote STOP is kept, everything else only as long as somebody could ask about it.
export async function forgetTheOld() {
  await pool.query("DELETE FROM chats WHERE NOT stopped AND (quiet_until IS NULL OR quiet_until < now())");
  await pool.query("DELETE FROM messages WHERE at < now() - interval '6 months'");
  await pool.query("DELETE FROM arrivals WHERE checked_in_at < now() - interval '6 months'"); // long arrived, see readArrivals
}
