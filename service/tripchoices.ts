// What helps to plan a trip right where somebody is: on the page Arrivals, after a booking or in
// Drivers and Cars. The trip as a whole is saved in movementservice.ts.
import type { PoolClient } from "pg";
import pool, { withTransaction } from "../db";
import { guestName } from "../models/guestDetailsSql";
import { spaced, whatsAppNumber } from "./messages/phone";
import { messageSettings } from "./messages/settings";
import { isOurs, placeName } from "./messages/trips";
import { BadInput } from "./ordering/errors";

const NOT_CHOSEN = "default"; // stands in the place of a driver or a car
const chosen = (value: string | null) => (value && value !== NOT_CHOSEN ? value : null);

// The number a guest can call, or null when it is missing or can't be right.
export const numberOfDriver = (phone: string | null) => {
  const number = whatsAppNumber(phone);
  return number && spaced(number);
};

// Nobody and no car is on two trips at the same time.
const isFree = (column: "driver" | "car_number", value: string) =>
  `NOT EXISTS (SELECT 1 FROM movement other WHERE other.movement_id <> trip.movement_id AND other.${column} = ${value}
     AND other.pickup_time <= trip.return_time AND other.return_time >= trip.pickup_time)`;

const GONE = "This trip is not there any more. Please reload the page.";

export async function choicesFor(movement_id: string) {
  const { rows } = await pool.query("SELECT pickup_location, pickup_time, driver, car_number FROM movement WHERE movement_id = $1", [movement_id]);
  const trip = rows[0];
  if (!trip) throw new BadInput(GONE);
  const [drivers, cars, guests] = await Promise.all([
    pool.query(`SELECT d.name, d.phone FROM drivers d, movement trip WHERE trip.movement_id = $1 AND ${isFree("driver", "d.name")} ORDER BY lower(d.name)`, [movement_id]),
    pool.query(`SELECT c.name, c.number FROM cars c, movement trip WHERE trip.movement_id = $1 AND ${isFree("car_number", "c.number")} ORDER BY lower(c.name), c.number`, [movement_id]),
    pool.query(
      `SELECT b.booking_id, trim(coalesce(${guestName("b", "g")}, '')) AS name FROM passengers p JOIN bookings b ON b.booking_id = p.booking_id
         LEFT JOIN guests g ON g.email = b.guest_email WHERE p.movement_id = $1 ORDER BY name`,
      [movement_id]
    ),
  ]);
  return {
    place: placeName(trip.pickup_location ?? ""),
    at: trip.pickup_time,
    driver: chosen(trip.driver),
    car: chosen(trip.car_number),
    drivers: drivers.rows.map(({ name, phone }: { name: string; phone: string | null }) => ({ name, number: numberOfDriver(phone) })),
    cars: cars.rows,
    guests: guests.rows,
  };
}

// Without a car, or without a number, these stay as they are.
export async function chooseDriver(movement_id: string, driver: string, car: string | null, phone: string | null) {
  return withTransaction(async (db) => {
    const trip = await db.query("SELECT 1 FROM movement WHERE movement_id = $1 FOR UPDATE", [movement_id]);
    if (!trip.rowCount) throw new BadInput(GONE);
    const { rows } = await db.query(
      `SELECT ${isFree("driver", "$2")} AS driver, ${isFree("car_number", "$3")} AS car, EXISTS (SELECT 1 FROM drivers WHERE name = $2) AS known FROM movement trip WHERE movement_id = $1`,
      [movement_id, driver, car]
    );
    if (!rows[0].known) throw new BadInput("This driver is not there any more. Please choose another one.");
    if (!rows[0].driver || !rows[0].car) return { ok: false, busy: rows[0].driver ? "car" : "driver" };
    await db.query("UPDATE movement SET driver = $2, car_number = coalesce($3, car_number) WHERE movement_id = $1", [movement_id, driver, car]);
    if (phone) await saveDriverPhone(driver, phone, db);
    return { ok: true };
  });
}

// An empty one takes the number away.
export async function saveDriverPhone(name: string, phone: string, db: Pick<PoolClient, "query"> = pool) {
  if (phone && !whatsAppNumber(phone)) throw new BadInput("Please check the number. One from another country needs its + in front.");
  const { rowCount } = await db.query("UPDATE drivers SET phone = $2 WHERE name = $1", [name, phone]);
  if (!rowCount) throw new BadInput("This driver is not there any more. Please reload the page.");
}

// ---- The places typed most, to tap instead of typing

const MOST = 3;
const USED = 5; // times in the last months, else it is not worth a tap

// "airport t3 (6E5013)" and "Airport T3 AI 302" are both Airport T3.
export function withoutFlight(typed: string): string {
  const words = typed.replace(/[(,;].*$/, "").split(/\s+/);
  const flight = words.findIndex((word) => /\d{3}/.test(word));
  const end = flight === -1 ? words.length : flight > 0 && /^[a-z\d]{2}$/i.test(words[flight - 1]) && !/^t\d$/i.test(words[flight - 1]) ? flight - 1 : flight;
  return words.slice(0, end).join(" ").trim();
}

export async function placesUsedMost() {
  const [{ houses }, { rows }] = await Promise.all([
    messageSettings(),
    pool.query(
      `SELECT place, count(*)::int AS times FROM (
         SELECT unnest(ARRAY[pickup_location, drop_location]) AS place, pickup_time FROM movement
         UNION ALL SELECT unnest(ARRAY[pickup_location, drop_location]), pickup_time FROM movement_logs
       ) typed WHERE pickup_time > now() - interval '120 days' AND trim(place) <> '' GROUP BY 1`
    ),
  ]);
  const used = new Map<string, { name: string; times: number }>();
  for (const { place, times } of rows) {
    const name = placeName(withoutFlight(place));
    const key = name.toLowerCase().replace(/[^a-z\d]/g, "");
    if (!key || isOurs(name, houses)) continue;
    used.set(key, { name: used.get(key)?.name ?? name, times: (used.get(key)?.times ?? 0) + times });
  }
  const others = [...used.values()].filter(({ times }) => times >= USED).sort((a, b) => b.times - a.times);
  return { ours: houses.map(placeName), others: others.slice(0, MOST).map(({ name }) => name) };
}
