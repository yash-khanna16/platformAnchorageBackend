// Who is ordering.
//
// Different people share a room, so a guest confirms once per stay: with the last 4 digits
// of the mobile number on the booking, or with a code sent to the email on it. The answer
// is a token for that one stay, good only in that room and only while the stay lasts.
//
// Misses and codes are kept in memory. A restart forgets them, and the guest asks again.
import { createHmac, randomInt } from "crypto";
import jwt from "jsonwebtoken";
import type { PoolClient } from "pg";
import pool from "../../db";
import { guestName, guestPhone } from "../../models/guestDetailsSql";
import { isRealEmail, sendCodeEmail } from "./mail";

const MINUTE = 60 * 1000;

export type Stay = {
  booking_id: string;
  room: string;
  checkin: Date;
  checkout: Date;
  name: string;
  phone: string;
  email: string;
  state: "now" | "later" | "ended";
};

type Db = Pick<PoolClient, "query">;
type Refused = { ok: false; reason: string; [more: string]: unknown };
type Confirmed = { ok: true; token: string; name: string };

const stayColumns = `
  s.booking_id, trim(s.room) AS room, s.checkin, s.checkout, coalesce(s.guest_email, '') AS email,
  coalesce(${guestName("s", "g")}, '') AS name, coalesce(${guestPhone("s", "g")}, '') AS phone,
  CASE WHEN s.checkin > now() THEN 'later' WHEN s.checkout <= now() THEN 'ended' ELSE 'now' END AS state`;

// Who stays in this room now, who can check in soon, and who has just left. Six hours is
// also how early the online check-in opens.
async function staysInRoom(room: string): Promise<Stay[]> {
  const { rows } = await pool.query(
    `SELECT ${stayColumns}
     FROM (
       SELECT booking_id, room, checkin, checkout, guest_email, guest_name, guest_phone FROM bookings
       UNION ALL SELECT booking_id, room, checkin, checkout, guest_email, guest_name, guest_phone FROM logs
     ) s LEFT JOIN guests g ON g.email = s.guest_email
     WHERE trim(s.room) = $1 AND s.checkout > now() - interval '12 hours' AND s.checkin < now() + interval '6 hours'
     ORDER BY s.checkin DESC`,
    [room.trim()]
  );
  return rows;
}

// `lock` makes two orders for the same stay wait for each other.
export async function readStay(booking_id: string, room: string, db: Db = pool, lock = false): Promise<Stay | null> {
  const { rows } = await db.query(
    `SELECT ${stayColumns}
     FROM bookings s LEFT JOIN guests g ON g.email = s.guest_email
     WHERE s.booking_id = $1 AND trim(s.room) = $2 ${lock ? "FOR UPDATE OF s" : ""}`,
    [booking_id, room.trim()]
  );
  return rows[0]?.state === "now" ? rows[0] : null;
}

export function guestFromToken(token: unknown): string | null {
  if (typeof token !== "string" || !token) return null;
  try {
    const { guest } = jwt.verify(token, process.env.JWT_SECRET_KEY as string) as { guest?: unknown };
    return typeof guest === "string" ? guest : null;
  } catch {
    return null;
  }
}

export async function currentStay(token: unknown, room: string): Promise<Stay | null> {
  const booking_id = guestFromToken(token);
  return booking_id ? readStay(booking_id, room) : null;
}

// ---- Names

const words = (name: string) =>
  name
    .replace(/^\s*(mr|mrs|ms|miss|dr|capt|captain)\b\.?\s*/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase().replace(/(^|[.'-])[a-z]/g, (start) => start.toUpperCase())); // A.K., O'Brien

export const firstName = (name: string): string | null => words(name)[0] ?? null;

const shortName = (name: string) => {
  const all = words(name);
  return all.length > 1 ? `${all[0]} ${all[all.length - 1][0]}.` : all[0] ?? "Guest";
};

type Named = { booking_id: string; name: string };
export const fullName = (guest: { name: string }) => words(guest.name).join(" ");

// "Ravi K.", and in full where two would look the same.
export function shortNames(guests: Named[]): string[] {
  const short = guests.map((guest) => shortName(guest.name));
  return guests.map((guest, index) => (short.filter((name) => name === short[index]).length > 1 ? fullName(guest) : short[index]));
}

// The same name twice in a room is one person.
export const oncePerPerson = <T extends Named>(guests: T[]): T[] =>
  guests.filter((guest, index) => guests.findIndex((other) => fullName(other) === fullName(guest)) === index);

// A key for lists of names that gives nothing away.
export const personKey = (guest: Named) =>
  createHmac("sha256", process.env.JWT_SECRET_KEY as string).update(`who:${guest.booking_id}`).digest("hex").slice(0, 20);

export const tokenFor = (guest: Named) => jwt.sign({ guest: guest.booking_id }, process.env.JWT_SECRET_KEY as string);

// ---- Confirming

// `matches` are the stays that fit the number or the email. Newest first.
function pickPerson(matches: Stay[], who: unknown): Confirmed | Refused {
  const here = matches.filter((stay) => stay.state === "now");
  if (here.length === 0) return matches.some((stay) => stay.state === "later") ? { ok: false, reason: "not_yet" } : { ok: false, reason: "ended" };

  const people = oncePerPerson(here);
  const chosen = people.length === 1 ? people[0] : people.find((stay) => personKey(stay) === who);
  if (!chosen) {
    const names = shortNames(people);
    return { ok: false, reason: "who", people: people.map((stay, index) => ({ id: personKey(stay), name: names[index] })) };
  }
  return { ok: true, token: tokenFor(chosen), name: firstName(chosen.name) ?? "" };
}

// The last 4 digits of every number in the field. Some hold two.
export function lastDigits(phone: string): string[] {
  const numbers = phone.split(/[\/,;&|\n]|\bor\b/i).flatMap((part) => {
    const digits = part.replace(/\D/g, "");
    if (digits.length <= 13) return [digits];
    const groups = part.split(/\s+/).map((group) => group.replace(/\D/g, "")).filter((group) => group.length >= 7);
    return groups.length > 1 ? groups : [digits, digits.slice(0, 10), digits.slice(0, -10)];
  });
  return [...new Set(numbers.filter((number) => number.length >= 7).map((number) => number.slice(-4)))];
}

const MISSES = 5;
const PAUSE = 15 * MINUTE;
const misses = new Map<string, { times: number[]; until: number }>();

// Confirming does not clear the misses. Otherwise somebody could guess a roommate's number
// four times, confirm themselves, and go on guessing.
export async function confirmByNumber(room: string, digits: string, who?: unknown): Promise<Confirmed | Refused> {
  const key = room.trim();
  const paused = () => {
    const until = misses.get(key)?.until ?? 0;
    const minutes = Math.ceil((until - Date.now()) / MINUTE);
    return minutes > 0 ? { ok: false as const, reason: "too_many", minutes } : null;
  };
  const before = paused();
  if (before) return before;

  const stays = (await staysInRoom(key)).map((stay) => ({ stay, numbers: lastDigits(stay.phone) }));
  // Looked at again, because other tries may have come in while the stays were read.
  const meanwhile = paused();
  if (meanwhile) return meanwhile;

  const matches = stays.filter(({ numbers }) => numbers.includes(digits)).map(({ stay }) => stay);
  if (matches.length > 0) return pickPerson(matches, who);

  // With no number to compare with, nobody can be right, so it is not the guest's miss.
  if (stays.some(({ numbers }) => numbers.length > 0)) {
    const now = Date.now();
    const times = [...(misses.get(key)?.times ?? []).filter((time) => time > now - PAUSE), now];
    misses.set(key, times.length >= MISSES ? { times: [], until: now + PAUSE } : { times, until: 0 });
  }
  return paused() ?? { ok: false, reason: "no_match" };
}

// ---- The code by email

const CODE_LIFE = 10 * MINUTE;
const CODE_TRIES = 5;
type Code = { code: string | null; sentAt: number; tries: number; sent: number };
const codes = new Map<string, Code>();
const codeKey = (room: string, email: string) => `${room.trim()} ${email.trim().toLowerCase()}`;

setInterval(() => {
  const old = Date.now() - 60 * MINUTE;
  codes.forEach((code, key) => code.sentAt < old && codes.delete(key));
  misses.forEach((record, key) => record.until < old && record.times.every((time) => time < old) && misses.delete(key));
}, 10 * MINUTE).unref();

const waitAfter = (sent: number) => (sent >= 2 ? 5 * MINUTE : MINUTE);

async function staysByEmail(room: string, email: string) {
  if (!isRealEmail(email)) return [];
  return (await staysInRoom(room)).filter((stay) => stay.email.trim().toLowerCase() === email.trim().toLowerCase());
}

export async function sendCode(room: string, email: string): Promise<{ ok: true; wait: number } | Refused> {
  const matches = await staysByEmail(room, email);
  if (matches.length === 0) return { ok: false, reason: "no_match" };
  if (!matches.some((stay) => stay.state === "now")) return pickPerson(matches, undefined) as Refused;

  const key = codeKey(room, email);
  const before = codes.get(key);
  const now = Date.now();
  if (before && now < before.sentAt + waitAfter(before.sent)) {
    return { ok: false, reason: "wait", seconds: Math.ceil((before.sentAt + waitAfter(before.sent) - now) / 1000) };
  }
  const sent = (before?.sent ?? 0) + 1;
  const code = String(randomInt(0, 1000000)).padStart(6, "0");
  codes.set(key, { code, sentAt: now, tries: 0, sent });
  try {
    await sendCodeEmail(matches[0].email.trim(), code);
  } catch (error) {
    // Nothing was sent, so the guest may try again at once.
    if (before) codes.set(key, before);
    else codes.delete(key);
    throw error;
  }
  return { ok: true, wait: waitAfter(sent) / 1000 };
}

export async function confirmByCode(room: string, email: string, typed: string, who?: unknown): Promise<Confirmed | Refused> {
  const matches = await staysByEmail(room, email);
  if (matches.length === 0) return { ok: false, reason: "no_match" };

  const record = codes.get(codeKey(room, email));
  if (!record || record.code === null || Date.now() > record.sentAt + CODE_LIFE) return { ok: false, reason: "old_code" };
  if (record.tries >= CODE_TRIES) return { ok: false, reason: "too_many" };
  if (record.code !== typed) {
    record.tries += 1;
    const left = CODE_TRIES - record.tries;
    return left > 0 ? { ok: false, reason: "wrong_code", left } : { ok: false, reason: "too_many" };
  }
  const answer = pickPerson(matches, who);
  if (answer.ok) record.code = null; // works once
  return answer;
}
