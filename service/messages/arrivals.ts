// Who is coming, and how far each guest is: the page Arrivals in the staff app.
//
// Guests can check in on the way, so having the ID is not the same as being there. That is what the
// button Arrived is for. Whoever checks in at the front desk, as before, has arrived by that.
import type { PoolClient } from "pg";
import pool, { withTransaction } from "../../db";
import { getCompanyNames } from "../../models/analyticsmodel";
import { guestCompany, guestName, guestPhone, hasArrived } from "../../models/guestDetailsSql";
import { tellStaffMealsChanged } from "../../socket";
import { letters, OtherName } from "../companynames";
import { BadInput } from "../ordering/errors";
import { planCheckInEmail } from "../ordering/followups";
import { MINUTE } from "../ordering/hours";
import { readComing } from "../website/portal";
import { whatsAppNumber } from "./phone";
import { messageSettings } from "./settings";
import { readTrips, Said, Trip, tripOf } from "./trips";

const HOUR = 60 * MINUTE;

// A message of which kind went out, or what else became of it. `at` keeps the parts of a second, so
// that it says exactly which one somebody has seen (see noteMessage).
export type Sent = { state: string; at: string; details: string | null; car: Partial<Said> | null };
export type Arrival = {
  booking_id: string;
  name: string;
  company: string;
  room: string;
  email: string;
  phone: string; // as typed
  booked_at: Date | null; // empty for bookings that the front desk didn't make
  due: Date; // the arrival as booked
  arrives: Date; // when the guest said to come, if that is later, and once the guest is there the real arrival
  checkin: Date; // as `due`, but for a guest who changed rooms since: that begins a new booking
  checkout: Date;
  changed_rooms: boolean; // the end of the time in the old room, not of the stay
  front: string | null;
  back: string | null;
  photo_refused_at: Date | null;
  arrived_at: Date | null;
  arrival_noted: boolean; // false for whoever was here before there was this page
  trip: Trip | null; // the hotel car that brings the guest to us
  ordered: string | null; // from where a website guest wants to be fetched, as long as there is no trip
  sent: Record<string, Sent>;
};

const STAY = "booking_id, room, checkin, checkout, guest_email, guest_name, guest_phone, guest_company, document_url, document_url_back";
const ALSO_ENDED = `(SELECT ${STAY} FROM bookings UNION ALL SELECT ${STAY} FROM logs)`;

// When a guest who changed rooms first came, once or several times ago: the time in an old room ended at
// the very moment the next one began (see editBookingData).
const CHANGED_ROOMS = `
  WITH RECURSIVE left_room AS (
    SELECT checkin, checkout FROM ${ALSO_ENDED} past WHERE extract(second FROM checkout) <> 0 AND checkin < checkout
  ), came AS (
    SELECT checkout AS moved, checkin FROM left_room
    UNION SELECT came.moved, earlier.checkin FROM came JOIN left_room earlier ON earlier.checkout = came.checkin
  )
  SELECT moved, min(checkin) AS checkin FROM came GROUP BY moved`;

async function readStays(which: string, values: unknown[], now: number, from = "bookings"): Promise<Arrival[]> {
  const { rows }: { rows: Arrival[] } = await pool.query(
    `SELECT s.booking_id, trim(coalesce(${guestName("s", "g")}, '')) AS name, trim(coalesce(${guestCompany("s", "g")}, '')) AS company,
       trim(s.room) AS room, trim(coalesce(s.guest_email, '')) AS email, trim(coalesce(${guestPhone("s", "g")}, '')) AS phone,
       a.booked_at, coalesce(before.checkin, s.checkin) AS due, s.checkin, s.checkout, extract(second FROM s.checkout) <> 0 AS changed_rooms,
       s.document_url AS front, s.document_url_back AS back, a.photo_refused_at,
       CASE WHEN ${hasArrived("s", "a")} THEN coalesce(a.arrived_at, s.checkin) END AS arrived_at, a.arrived_at IS NOT NULL AS arrival_noted,
       (SELECT coalesce(jsonb_object_agg(kind, jsonb_build_object('state', state, 'at', at, 'details', details, 'car', car)), '{}')
        FROM messages WHERE booking_id = s.booking_id) AS sent
     FROM ${from} s LEFT JOIN guests g ON g.email = s.guest_email LEFT JOIN arrivals a ON a.booking_id = s.booking_id
       LEFT JOIN (${CHANGED_ROOMS}) before ON before.moved = s.checkin
     WHERE ${which}
     ORDER BY due, s.booking_id`,
    values
  );
  const ids = rows.map((guest) => guest.booking_id);
  const [trips, coming, { houses }, names] = await Promise.all([readTrips(ids), readComing(ids), messageSettings(), getCompanyNames()]);
  const nameOf = new Map<string, string>(names.rows.map(({ typed, company }: OtherName) => [letters(typed), company])); // one company in several spellings
  return rows.map((guest) => {
    const { from, pick_up } = (!guest.arrived_at && coming.get(guest.booking_id)) || { from: null, pick_up: null };
    const arrives = new Date(Math.max(guest.due.getTime(), from ?? 0));
    const trip = tripOf(trips.get(guest.booking_id) ?? [], arrives, Boolean(guest.arrived_at), houses, now);
    return { ...guest, arrives, company: nameOf.get(letters(guest.company)) ?? guest.company, trip, ordered: trip ? null : pick_up };
  });
}

// Everybody who is here or still comes.
export const readGuests = (now = Date.now()) => readStays("s.checkout > $1", [new Date(now)], now);

// Who left between these two moments.
export const whoLeft = (from: number, to: number) => readStays("s.checkout > $1 AND s.checkout <= $2", [new Date(from), new Date(to)], to, ALSO_ENDED);

// Also after the stay.
export const arrivalOf = async (booking_id: string): Promise<Arrival | undefined> => (await readStays("s.booking_id = $1", [booking_id], Date.now(), ALSO_ENDED))[0];

// Once a pick-up is entered, its time says more than the one of the booking.
export const arrivesAt = ({ arrived_at, arrives, trip }: Arrival, ride: number) =>
  trip && !arrived_at ? trip.at.getTime() + ride * MINUTE : arrives.getTime();

// Whose number it is.
export async function guestsWith(number: string): Promise<Arrival[]> {
  return (await readGuests()).filter((guest) => whatsAppNumber(guest.phone) === number);
}

// ---- How far a guest is

export async function noteBooking(booking_id: string, db: Pick<PoolClient, "query">) {
  await db.query("INSERT INTO arrivals (booking_id, booked_at) VALUES ($1, now())", [booking_id]);
}

export async function noteCheckIn(booking_id: string, arrived: boolean, db: Pick<PoolClient, "query">) {
  await db.query(
    `INSERT INTO arrivals (booking_id, checked_in_at, arrived_at) VALUES ($1, now(), CASE WHEN $2 THEN now() END)
     ON CONFLICT (booking_id) DO UPDATE SET checked_in_at = now(), arrived_at = coalesce(arrivals.arrived_at, excluded.arrived_at)`,
    [booking_id, arrived]
  );
}

// The stay begins now. But a tap that was forgotten until the next morning must not take a night off the
// bill, so many hours after the guest was expected the planned time stays.
const FORGOTTEN = 6 * HOUR;

export async function arrive(booking_id: string): Promise<{ ok: boolean; reason?: string }> {
  const [guest, { ride }] = await Promise.all([arrivalOf(booking_id), messageSettings()]);
  const answer = await withTransaction(async (db) => {
    const { rows } = await db.query("SELECT checkin, checkout, document_url FROM bookings WHERE booking_id = $1 FOR UPDATE", [booking_id]);
    const stay = rows[0];
    const now = Date.now();
    if (!stay || stay.checkout.getTime() <= now) return { ok: false, reason: "gone" };
    if (!stay.document_url) return { ok: false, reason: "no_id" };
    const expected = [stay.checkin.getTime(), guest ? arrivesAt(guest, ride) : stay.checkin.getTime()];
    if (Math.min(...expected) > now + 12 * HOUR) return { ok: false, reason: "another_day" }; // the booking has to be changed first
    const at = now - Math.max(...expected) > FORGOTTEN ? stay.checkin : new Date(now);
    const { rowCount } = await db.query("UPDATE arrivals SET arrived_at = $2 WHERE booking_id = $1 AND checked_in_at IS NOT NULL AND arrived_at IS NULL", [booking_id, at]);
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
  const { rowCount } = await db.query("SELECT 1 FROM arrivals WHERE booking_id = $1 AND checked_in_at IS NOT NULL AND arrived_at IS NULL", [booking_id]);
  return Boolean(rowCount);
}

// The ID can't be read. The guest checks in once more, with the same link.
export async function forgetPhotos(booking_id: string) {
  const done = await withTransaction(async (db) => {
    const { rowCount } = await db.query(
      "UPDATE arrivals SET checked_in_at = NULL, photo_refused_at = now() WHERE booking_id = $1 AND checked_in_at IS NOT NULL AND arrived_at IS NULL",
      [booking_id]
    );
    if (rowCount) {
      await db.query("UPDATE bookings SET document_url = NULL, document_url_back = NULL WHERE booking_id = $1", [booking_id]);
      await db.query("DELETE FROM messages WHERE booking_id = $1 AND kind = 'photo'", [booking_id]); // one from the chat was the one that can't be read
    }
    return rowCount;
  });
  if (done) return;
  // The same tap once more, on a bad line.
  const { rowCount: justAsked } = await pool.query(
    "SELECT 1 FROM arrivals WHERE booking_id = $1 AND checked_in_at IS NULL AND photo_refused_at > now() - interval '1 minute'",
    [booking_id]
  );
  if (!justAsked) throw new BadInput("This guest is here already. Please take the photo at the front desk.");
}
