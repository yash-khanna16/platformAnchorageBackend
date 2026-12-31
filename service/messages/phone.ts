// Phone numbers the way WhatsApp wants them: only digits, with the country in front.
import pool from "../../db";
import { guestName, guestPhone } from "../../models/guestDetailsSql";
import { firstName } from "../ordering/guest";

const INDIAN = /^(?:91)?([6-9]\d{9})$/;

// Staff type numbers by hand: with 0, 91 or +91 in front, with spaces, and some fields hold two.
// Gives back the first one that can have WhatsApp. A foreign number needs its + or 00, because
// without it nobody can tell it from an Indian one with a digit too many.
export function whatsAppNumber(typed: string | null | undefined): string | null {
  for (const part of (typed ?? "").split(/[\/,;&|\n]|\bor\b/i)) {
    const digits = part.replace(/\D/g, "").replace(/^0+/, "");
    if (/^(\d)\1*$/.test(digits)) continue; // 9999999999, typed because the form wants a number
    // Two numbers with nothing but a space between them are looked at from the front.
    const indian = INDIAN.exec(digits) ?? (digits.length >= 20 ? INDIAN.exec(digits.slice(0, 12)) ?? INDIAN.exec(digits.slice(0, 10)) : null);
    if (indian) return `91${indian[1]}`;
    const foreign = /^\s*(\+|00)/.test(part) && !digits.startsWith("91") && digits.length >= 8 && digits.length <= 15;
    if (foreign) return digits;
  }
  return null;
}

// "98765 01234", and a foreign one with its country.
export const spaced = (number: string) => (INDIAN.test(number) ? `${number.slice(-10, -5)} ${number.slice(-5)}` : `+${number}`);

// A number that three or more people gave within a year belongs to a company or an agent. Nothing is
// sent there, because the message is for the guest. Compared by first name, so that "Capt. Ravi Kumar"
// and "Ravi K" are one person.
const PEOPLE = 3;

export async function companyNumbers(): Promise<Set<string>> {
  const { rows } = await pool.query(
    `SELECT DISTINCT ${guestPhone("s", "g")} AS phone, ${guestName("s", "g")} AS name
     FROM (
       SELECT guest_email, guest_phone, guest_name, checkin FROM bookings
       UNION ALL SELECT guest_email, guest_phone, guest_name, checkin FROM logs
     ) s LEFT JOIN guests g ON g.email = s.guest_email
     WHERE s.checkin > now() - interval '1 year'`
  );
  const people = new Map<string, Set<string>>();
  for (const { phone, name } of rows) {
    const number = whatsAppNumber(phone);
    if (number) people.set(number, (people.get(number) ?? new Set()).add(firstName(name ?? "") ?? ""));
  }
  return new Set([...people].filter(([, names]) => names.size >= PEOPLE).map(([number]) => number));
}

// Why no message goes to a number that somebody just typed. Null: one can, or the field is empty.
export async function problemWithNumber(typed: string): Promise<"company" | "short" | "long" | "unclear" | null> {
  const number = whatsAppNumber(typed);
  if (number) return (await companyNumbers()).has(number) ? "company" : null;
  const digits = typed.replace(/\D/g, "").replace(/^0+/, "");
  if (!digits) return null;
  const own = digits.startsWith("91") && digits.length !== 10 ? digits.slice(2) : digits;
  return own.length < 10 ? "short" : own.length > 10 ? "long" : "unclear";
}
