// The personal link of a booking, orders.platformanchorage.com/g/<code>.
//
// It is sent only to the guest's own phone, so whoever has it is signed in. It belongs to the booking
// and names no room, because the front desk can still change the room while the guest is on the way.
// Before the arrival it opens the check-in, afterwards the app for the room the guest is in by then.
import { createHmac } from "crypto";
import type { PoolClient } from "pg";
import pool from "../../db";
import { guestName, guestPhone } from "../../models/guestDetailsSql";
import { firstName, oncePerPerson, personKey, shortNames, tokenFor } from "../ordering/guest";
import { APP } from "../ordering/mail";
import { HAS_ARRIVED } from "./arrivals";
import { whatsAppNumber } from "./phone";

const HOUR = 60 * 60 * 1000;

// Worked out from the booking, so there is nothing to store. 32 signs, none that look alike.
const SIGNS = "abcdefghijkmnpqrstuvwxyz23456789";
export const codeOf = (booking_id: string) =>
  [...createHmac("sha256", process.env.JWT_SECRET_KEY as string).update(`link:${booking_id}`).digest()]
    .slice(0, 10)
    .map((byte) => SIGNS[byte % SIGNS.length])
    .join("");
export const linkTo = (booking_id: string) => `${APP}/g/${codeOf(booking_id)}`;

type Traveller = { booking_id: string; room: string; name: string; phone: string; checkin: Date; checked_in: boolean; arrived: boolean; photos: string | null };

// The guest the link belongs to, and whoever arrives with them and gave the same number. Nobody when
// the stay is over or the code is wrong.
export async function behindLink(code: string, db: Pick<PoolClient, "query"> = pool): Promise<Traveller[]> {
  const { rows }: { rows: Traveller[] } = await db.query(
    `SELECT s.booking_id, trim(s.room) AS room, coalesce(${guestName("s", "g")}, '') AS name, ${guestPhone("s", "g")} AS phone, s.checkin,
       s.document_url IS NOT NULL AS checked_in,
       ${HAS_ARRIVED} AS arrived,
       (SELECT details FROM messages WHERE booking_id = s.booking_id AND kind = 'photo' AND state = 'saved') AS photos
     FROM bookings s LEFT JOIN guests g ON g.email = s.guest_email LEFT JOIN arrivals a ON a.booking_id = s.booking_id
     WHERE s.checkout > now()`
  );
  const own = rows.find((stay) => codeOf(stay.booking_id) === code);
  if (!own) return [];
  const number = whatsAppNumber(own.phone);
  const withThem = rows.filter(
    (stay) => stay !== own && number && whatsAppNumber(stay.phone) === number && Math.abs(stay.checkin.getTime() - own.checkin.getTime()) < 12 * HOUR
  );
  return oncePerPerson([own, ...withThem]);
}

// For the button "Rate your stay". It goes out after the check-out, when everything else behind the link has ended.
export async function stayToRate(code: string) {
  const { rows }: { rows: { booking_id: string }[] } = await pool.query(
    "SELECT booking_id FROM bookings WHERE checkin < now() UNION ALL SELECT booking_id FROM logs WHERE checkout > now() - interval '1 year'"
  );
  const stay = rows.find(({ booking_id }) => codeOf(booking_id) === code);
  return stay ? { ok: true, booking_id: stay.booking_id } : { ok: false, reason: "gone" };
}

export async function openLink(code: string) {
  const people = await behindLink(code);
  const own = people[0];
  if (!own) return { ok: false, reason: "gone" };
  if (own.arrived) return { ok: true, room: own.room, token: tokenFor(own) };
  const coming = people.filter((guest) => !guest.arrived);
  const names = shortNames(coming);
  return {
    ok: true,
    people: coming.map((guest, index) => ({
      id: personKey(guest),
      name: names[index],
      first: firstName(guest.name),
      done: guest.checked_in,
      photos: guest.photos?.split(" ") ?? [], // front and back from the chat, after the guest said yes to them there
    })),
  };
}
