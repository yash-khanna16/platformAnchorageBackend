// What the desk's own pages have to know about website bookings.
//
// A website guest has the room alone, except for people the desk adds with the booking's code in
// Remarks. When the desk moves, changes or deletes such a stay, the website follows.
import type { PoolClient } from "pg";
import pool from "../../db";
import { isRealEmail } from "../ordering/mail";
import { dayAfterChange, dayOf, range, tonight, wholeMinute } from "./days";
import { readHouse } from "./house";
import { planEmails } from "./outbox";

type Db = Pick<PoolClient, "query">;
type Time = { checkin: Date; checkout: Date };
type Row = Time & { booking_id?: string; remarks?: string | null; website_code?: string | null };

// Before anything about a stay is changed, so that the desk and the guest take turns. Gives back its code.
export async function lockWebsiteBooking(booking_id: string, db: Db): Promise<string | null> {
  const { rows } = await db.query(
    "SELECT code FROM website_bookings WHERE id = (SELECT website_id FROM website_rooms WHERE booking_id = $1) FOR UPDATE",
    [booking_id]
  );
  return rows[0]?.code ?? null;
}

const names = (row: Row, code?: string | null) => !!code && new RegExp(`\\b${code}\\b`, "i").test(row.remarks ?? "");
const together = (a: Row, b: Row) => (!!a.website_code && a.website_code === b.website_code) || names(a, b.website_code) || names(b, a.website_code);
const overlap = (a: Time, b: Time) => a.checkin < b.checkout && a.checkout > b.checkin;
const earlier = (a: Date, b: Date) => (a < b ? a : b);
const later = (a: Date, b: Date) => (a > b ? a : b);

// Why this stay can't be in this room, or null. `before` is the stay as it was until now: that time
// belongs to the guest already, so only the added time is looked at.
export function websiteClash(room: string, stay: Row, others: Row[], before?: Time): string | null {
  const added: Time[] = before
    ? [
        { checkin: stay.checkin, checkout: earlier(stay.checkout, before.checkin) },
        { checkin: later(stay.checkin, before.checkout), checkout: stay.checkout },
      ].filter((part) => part.checkin < part.checkout)
    : [stay];
  const other = others.find((one) => (stay.website_code || one.website_code) && !together(stay, one) && added.some((part) => overlap(part, one)));
  if (!other) return null;
  const when = range(dayOf(other.checkin.getTime()), dayOf(other.checkout.getTime()));
  return other.website_code
    ? `Room ${room} is sold on the website from ${when}. Please choose another room. For someone who shares the room with this guest, write ${other.website_code} in Remarks.`
    : `This guest booked on the website and has the room alone. Somebody else is in room ${room} from ${when}. Please choose another room.`;
}

export async function websiteCodeOf(booking_id: string, db: Db): Promise<string | null> {
  const { rows } = await db.query("SELECT w.code FROM website_rooms r JOIN website_bookings w ON w.id = r.website_id WHERE r.booking_id = $1", [booking_id]);
  return rows[0]?.code ?? null;
}

// In SQL, for emails that speak of the stay: website guests who didn't come give no word, and the desk
// leaves the booking as it is. With one ID photo in any of their rooms they are here.
export const neverCame = (booking_id: string) => `EXISTS (
  SELECT 1 FROM website_rooms mine WHERE mine.booking_id = ${booking_id} AND NOT EXISTS (
    SELECT 1 FROM website_rooms every LEFT JOIN bookings b USING (booking_id) LEFT JOIN logs l USING (booking_id)
    WHERE every.website_id = mine.website_id AND coalesce(b.document_url, l.document_url) IS NOT NULL
  )
)`;

// For the audit log.
export async function guestOfCode(code: string): Promise<{ name?: string; phone?: string }> {
  const { rows } = await pool.query("SELECT name, phone FROM website_bookings WHERE code = upper(trim($1))", [code]);
  return rows[0] ?? {};
}

type Stay = Time & { room: string; name: string; phone: string; email: string };

// The desk changed a stay. The guest pays for the days it has now, and hears from us at the address
// it has now. If the desk corrected that address, the confirmation goes out once more.
export async function followOnWebsite(booking_id: string, before: Stay, after: Stay, db: Db): Promise<void> {
  const { rows } = await db.query(
    `SELECT website_id, check_in::text AS from, check_out::text AS to,
       nr = (SELECT min(nr) FROM website_rooms o WHERE o.website_id = r.website_id AND NOT o.removed) AS first
     FROM website_rooms r WHERE booking_id = $1`,
    [booking_id]
  );
  if (!rows[0]) return;
  const { website_id, from, to, first } = rows[0];
  const { times } = await readHouse(db);
  const same = (a: Date, b: Date) => wholeMinute(a.getTime()) === wholeMinute(b.getTime()); // the forms have no seconds
  await db.query("UPDATE website_rooms SET room = $2, check_in = $3, check_out = $4 WHERE booking_id = $1", [
    booking_id,
    after.room,
    same(before.checkin, after.checkin) ? from : dayAfterChange(from, after.checkin.getTime(), times, (time) => tonight(time, times)),
    same(before.checkout, after.checkout) ? to : dayAfterChange(to, after.checkout.getTime(), times, dayOf),
  ]);
  if (!first) return; // the other rooms are for friends, with names of their own
  for (const field of ["name", "phone", "email"] as const) {
    if (after[field] === before[field] || (field === "email" && !isRealEmail(after.email))) continue;
    await db.query(`UPDATE website_bookings SET ${field} = $2 WHERE id = $1`, [website_id, after[field]]);
    if (field !== "email") continue;
    await db.query("UPDATE website_bookings SET unchecked = false WHERE id = $1", [website_id]); // now the desk knows it
    await planEmails(db, website_id, ["booked"]);
  }
}

// The desk deletes a stay. If it was the last room of a website booking, the booking is cancelled.
export async function deleteOnWebsite(booking_id: string, db: Db): Promise<void> {
  if (!(await lockWebsiteBooking(booking_id, db))) return;
  const { rows } = await db.query(
    `SELECT r.website_id, s.checkout > now() AS ahead,
       EXISTS (SELECT 1 FROM website_rooms o WHERE o.website_id = r.website_id AND o.booking_id <> r.booking_id AND NOT o.removed) AS others
     FROM website_rooms r JOIN bookings s USING (booking_id) WHERE r.booking_id = $1`,
    [booking_id]
  );
  if (!rows[0]) return;
  const { website_id, ahead, others } = rows[0];
  if (others) {
    await db.query("UPDATE website_rooms SET removed = true WHERE booking_id = $1", [booking_id]);
    return;
  }
  await db.query("UPDATE website_bookings SET status = 'cancelled', cancelled_by = 'desk', cancelled_at = now() WHERE id = $1", [website_id]);
  if (ahead) await planEmails(db, website_id, ["cancelled", "cancelled_desk"]);
}
