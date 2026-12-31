// The hotel car that brings a guest to us.
//
// Staff enter a trip when they come to it: with the booking or long after it, first without a driver or
// a car, and corrected later. So it is read afresh every time.
import pool from "../../db";
import { fullName } from "../ordering/guest";
import { DAY, MINUTE } from "../ordering/hours";
import { spaced, whatsAppNumber } from "./phone";

const HOUR = 60 * MINUTE;

export type Trip = {
  id: string | null;
  at: Date;
  place: string; // where it begins, as typed
  driver: string | null;
  driver_phone: string | null;
  car: string | null;
  number: string | null; // of the car
};

// Trips that are over soon move to the logs, while the guest may still be on the way.
export async function readTrips(bookings: string[]): Promise<Map<string, Trip[]>> {
  const { rows } = await pool.query(
    `SELECT p.booking_id, movement_id AS id, m.pickup_time AS at, trim(coalesce(m.pickup_location, '')) AS place, nullif(nullif(trim(m.driver), 'default'), '') AS driver,
       d.phone AS driver_phone, c.name AS car, nullif(nullif(trim(m.car_number), 'default'), '') AS number
     FROM (SELECT booking_id, movement_id FROM passengers UNION SELECT booking_id, movement_id FROM passengers_logs) p
       JOIN (
         SELECT movement_id, pickup_time, pickup_location, driver, car_number FROM movement
         UNION ALL SELECT movement_id, pickup_time, pickup_location, driver, car_number FROM movement_logs WHERE pickup_time > now() - interval '3 days'
       ) m USING (movement_id)
       LEFT JOIN drivers d ON d.name = m.driver LEFT JOIN cars c ON c.number = m.car_number
     WHERE p.booking_id = ANY($1) AND m.pickup_time IS NOT NULL
     ORDER BY m.pickup_time`,
    [bookings]
  );
  const trips = new Map<string, Trip[]>();
  for (const { booking_id, ...trip } of rows) trips.set(booking_id, [...(trips.get(booking_id) ?? []), trip]);
  return trips;
}

const plain = (place: string) => place.toLowerCase().replace(/[^a-z0-9]/g, "");

export const isOurs = (place: string, houses: string[]) => houses.map(plain).filter(Boolean).some((house) => plain(place).startsWith(house));

// It never starts at our own house, and it is within a day of the planned arrival, which may be a rough
// time. Of several it is the first one until that is long over: whoever missed it gets another. For a
// guest who is here it is the last one before that.
export function tripOf(trips: Trip[], arrives: Date, isHere: boolean, houses: string[], now: number): Trip | null {
  const latest = arrives.getTime() + (isHere ? HOUR : DAY);
  const possible = trips.filter(({ place, at }) => {
    const time = at.getTime();
    return time > arrives.getTime() - DAY && time < latest && !isOurs(place, houses);
  });
  const last = possible[possible.length - 1] ?? null;
  return isHere ? last : possible.find(({ at }) => at.getTime() > now - 3 * HOUR) ?? last;
}

// ---- What a message says about it

// Staff type "airport t3(6e5013)": Airport T3 (6E5013)
export const placeName = (typed: string) =>
  typed
    .replace(/\s*\(\s*/g, " (")
    .split(/\s+/)
    .map((word) => (/\d/.test(word) ? word.toUpperCase() : word.replace(/^[^a-z]*[a-z]/i, (start) => start.toUpperCase())))
    .join(" ")
    .trim();

const joined = (...parts: (string | null)[]) => parts.filter(Boolean).join(", ");

export type Said = { driver: string; car: string; place: string; at: string };
export function saidAbout({ driver, driver_phone, car, number, place, at }: Trip): Said {
  const phone = whatsAppNumber(driver_phone);
  return {
    driver: driver ? joined(fullName({ name: driver }), phone && spaced(phone)) : "",
    car: joined(car, number),
    place: placeName(place),
    at: at.toISOString(),
  };
}
