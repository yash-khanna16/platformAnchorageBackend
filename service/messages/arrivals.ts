// Who is coming, and how far each guest is: the page Arrivals in the staff app.
//
// Guests can check in on the way, so having the ID is not the same as being there. That is what the
// button Arrived is for. Whoever checks in at the front desk, as before, has arrived by that.
import type { PoolClient } from "pg";
import pool, { withTransaction } from "../../db";
import { guestCompany, guestName, guestPhone } from "../../models/guestDetailsSql";
import { tellStaffMealsChanged } from "../../socket";
import { BadInput } from "../ordering/errors";
import { planCheckInEmail } from "../ordering/followups";
import { DAY, startOfDay } from "../ordering/hours";
import { whatsAppNumber } from "./phone";
import { messageSettings } from "./settings";
import type { Kind } from "./texts";

const HOUR = 60 * 60 * 1000;

export type Trip = { at: string; place: string; driver: string | null; driver_phone: string | null; car: string | null; number: string | null };
export type Sent = { state: string; at: string; details: string | null };
export type Arrival = {
  booking_id: string;
  name: string;
  company: string;
  room: string;
  email: string;
  phone: string; // as typed
  arrives: Date; // the planned arrival, and once the guest is there the real one
  checkin: Date; // the same, but for a guest who changed rooms since: that begins a new booking
  checkout: Date;
  front: string | null;
  back: string | null;
  arrived_at: Date | null;
  trip: Trip | null; // the hotel car that brings the guest to us
  sent: Partial<Record<Kind | "thanks" | "photo", Sent>>;
};

// What the message about the car says. Another text here later means that something changed.
export const tripDetails = (trip: Trip) => [trip.driver, trip.driver_phone, trip.car, trip.number, trip.place, new Date(trip.at).getTime()].join("|");

// A trip from the airport or a station begins around the planned arrival, and never at our own house.
async function readArrivals(which: string, values: unknown[]): Promise<Arrival[]> {
  const { houses } = await messageSettings();
  const { rows } = await pool.query(
    `SELECT s.booking_id, trim(coalesce(${guestName("s", "g")}, '')) AS name, trim(coalesce(${guestCompany("s", "g")}, '')) AS company,
       trim(s.room) AS room, trim(coalesce(s.guest_email, '')) AS email, trim(coalesce(${guestPhone("s", "g")}, '')) AS phone,
       coalesce(before.checkin, s.checkin) AS arrives, s.checkin, s.checkout, s.document_url AS front, s.document_url_back AS back,
       CASE WHEN a.booking_id IS NULL AND s.document_url IS NOT NULL THEN s.checkin ELSE a.arrived_at END AS arrived_at,
       (SELECT to_jsonb(trip) FROM (
          SELECT m.pickup_time AS at, trim(m.pickup_location) AS place, nullif(m.driver, 'default') AS driver, d.phone AS driver_phone,
            c.name AS car, nullif(m.car_number, 'default') AS number
          FROM passengers p JOIN movement m ON m.movement_id = p.movement_id
            LEFT JOIN drivers d ON d.name = m.driver LEFT JOIN cars c ON c.number = m.car_number
          WHERE p.booking_id = s.booking_id AND lower(trim(m.pickup_location)) <> ALL($1)
            AND m.pickup_time BETWEEN s.checkin - interval '8 hours' AND s.checkin + interval '3 hours'
          ORDER BY m.pickup_time LIMIT 1
        ) trip) AS trip,
       (SELECT coalesce(jsonb_object_agg(kind, jsonb_build_object('state', state, 'at', at, 'details', details)), '{}')
        FROM messages WHERE booking_id = s.booking_id) AS sent
     FROM bookings s LEFT JOIN guests g ON g.email = s.guest_email LEFT JOIN arrivals a ON a.booking_id = s.booking_id
       LEFT JOIN (
         -- the stay in the old room ended at the very moment this one began (see editBookingData)
         SELECT checkout, guest_name, min(checkin) AS checkin
         FROM (SELECT checkin, checkout, guest_name FROM bookings UNION ALL SELECT checkin, checkout, guest_name FROM logs) past
         WHERE extract(second FROM checkout) <> 0 GROUP BY checkout, guest_name
       ) before ON before.checkout = s.checkin AND before.guest_name IS NOT DISTINCT FROM s.guest_name
     WHERE ${which}
     ORDER BY arrives, s.booking_id`,
    [houses.map((house) => house.trim().toLowerCase()), ...values]
  );
  return rows;
}

export const arrivalsBetween = (from: number, to: number) =>
  readArrivals("s.checkout > now() AND coalesce(before.checkin, s.checkin) >= $2 AND coalesce(before.checkin, s.checkin) < $3", [new Date(from), new Date(to)]);

// Everybody who arrives on the day that holds `at`. On the day itself also who should have come in the
// twelve hours before and is still on the way.
export async function arrivalsOn(at: number): Promise<Arrival[]> {
  const from = startOfDay(at);
  const late = startOfDay(Date.now()) === from ? Date.now() - 12 * HOUR : from;
  const arrivals = await arrivalsBetween(Math.min(from, late), from + DAY);
  return arrivals.filter((guest) => guest.arrives.getTime() >= from || !guest.arrived_at);
}

// Whose number it is, among everybody who is here or still comes.
export async function guestsWith(number: string): Promise<Arrival[]> {
  return (await readArrivals("s.checkout > now()", [])).filter((guest) => whatsAppNumber(guest.phone) === number);
}

export const arrivalOf = async (booking_id: string): Promise<Arrival | undefined> => (await readArrivals("s.booking_id = $2 AND s.checkout > now()", [booking_id]))[0];

// ---- Being there

export async function noteCheckIn(booking_id: string, arrived: boolean, db: Pick<PoolClient, "query">) {
  await db.query(
    `INSERT INTO arrivals (booking_id, arrived_at) VALUES ($1, CASE WHEN $2 THEN now() END)
     ON CONFLICT (booking_id) DO UPDATE SET arrived_at = coalesce(arrivals.arrived_at, excluded.arrived_at)`,
    [booking_id, arrived]
  );
}

// The stay begins now. But a tap that was forgotten until the next morning must not take a night off the
// bill, so many hours after the planned arrival that time stays.
const FORGOTTEN = 6 * HOUR;

export async function arrive(booking_id: string): Promise<{ ok: boolean; reason?: string }> {
  const answer = await withTransaction(async (db) => {
    const { rows } = await db.query("SELECT checkin, checkout, document_url FROM bookings WHERE booking_id = $1 FOR UPDATE", [booking_id]);
    const stay = rows[0];
    const now = Date.now();
    if (!stay || stay.checkout.getTime() <= now) return { ok: false, reason: "gone" };
    if (!stay.document_url) return { ok: false, reason: "no_id" };
    if (stay.checkin.getTime() > now + 12 * HOUR) return { ok: false, reason: "another_day" }; // the booking has to be changed first
    const at = now - stay.checkin.getTime() > FORGOTTEN ? stay.checkin : new Date(now);
    const { rowCount } = await db.query("UPDATE arrivals SET arrived_at = $2 WHERE booking_id = $1 AND arrived_at IS NULL", [booking_id, at]);
    if (rowCount) await db.query("UPDATE bookings SET checkin = $2 WHERE booking_id = $1", [booking_id, at]);
    return { ok: true, first: Boolean(rowCount) };
  });
  if (answer.first) {
    planCheckInEmail(booking_id);
    tellStaffMealsChanged(); // the meal list says when somebody arrived
  }
  return answer.ok ? { ok: true } : answer;
}

// Checked in from the car and not here yet.
export async function isOnTheWay(booking_id: string, db: Pick<PoolClient, "query"> = pool): Promise<boolean> {
  const { rowCount } = await db.query("SELECT 1 FROM arrivals WHERE booking_id = $1 AND arrived_at IS NULL", [booking_id]);
  return Boolean(rowCount);
}

// The ID can't be read. The guest checks in once more, with the same link.
export async function forgetPhotos(booking_id: string) {
  const done = await withTransaction(async (db) => {
    const { rowCount } = await db.query("DELETE FROM arrivals WHERE booking_id = $1 AND arrived_at IS NULL", [booking_id]);
    if (rowCount) {
      await db.query("UPDATE bookings SET document_url = NULL, document_url_back = NULL WHERE booking_id = $1", [booking_id]);
      // Asked for before, that must not hold back the message now. And a photo from the chat was the one that can't be read.
      await db.query("DELETE FROM messages WHERE booking_id = $1 AND kind IN ('again', 'photo')", [booking_id]);
    }
    return rowCount;
  });
  if (!done) throw new BadInput("This guest is here already. Please take the photo at the front desk.");
}
