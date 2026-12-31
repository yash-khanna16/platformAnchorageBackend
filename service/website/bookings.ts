// Bookings made on the website.
//
// Every room of a booking is an ordinary row in `bookings`, so it is on all pages the desk
// already uses. What the desk changes there counts here too, see portal.ts.
import { randomBytes, randomInt, randomUUID } from "crypto";
import type { PoolClient } from "pg";
import pool, { withTransaction } from "../../db";
import { hasArrived } from "../../models/guestDetailsSql";
import { addBooking, fetchBookingDetails, lockRoom } from "../../models/guestmodel";
import { deleteMealsOfBooking } from "../../models/queries";
import { tellStaffMealsChanged } from "../../socket";
import { deleteMovementByBookingIdService } from "../movementservice";
import { BadInput } from "../ordering/errors";
import { noEmail } from "../ordering/mail";
import { priorityQueue } from "../priorityqueue";
import { addDays, dayOf, hoursOf, tonight } from "./days";
import { House, readHouse, whoSleeps } from "./house";
import { planEmails } from "./outbox";
import { addUp, agreedPrices, divide, freeRooms, isOpen, Part, quoteFor, readStock, Stock, toCollect } from "./rooms";
import { Plan, readSettings, WebsiteSettings } from "./settings";
import type { Source } from "./source";

type Db = Pick<PoolClient, "query">;

// ---- Reading

// A car that fetches the guests: from where, and what it costs with GST. `note`: what comes on top.
export type PickUp = { name: string; price: number; note?: string };
// The box "Send me offers": ticked from the start and left so, ticked by the guest, or the tick taken away.
export type Offers = "left" | "yes" | "no";

export type State = "confirmed" | "inside" | "over" | "cancelled";
type Room = Part & { booking_id: string; room: string; from: string; to: string; there: boolean; arrived: boolean; leaves: string | null };
export type Booking = {
  id: string;
  code: string;
  key: string;
  state: State;
  cancelled_by: string | null;
  type: string;
  typeName: string;
  plan: Plan;
  guests: number;
  from: string;
  to: string;
  name: string;
  phone: string;
  email: string;
  arrival: string | null;
  company: string | null;
  gstin: string | null;
  unchecked: boolean; // nobody knows if the email is right, see codes.ts
  pick_up: PickUp | null;
  offers: Offers | null;
  offers_text: string | null;
  rooms: Room[];
  total: number;
  created_at: Date;
};

const SELECT = `
  SELECT w.*, r.rooms
  FROM website_bookings w JOIN LATERAL (
    SELECT json_agg(json_build_object(
      'booking_id', r.booking_id, 'room', r.room, 'guests', r.guests, 'prices', r.prices, 'from', r.check_in, 'to', r.check_out,
      'there', b.booking_id IS NOT NULL OR l.booking_id IS NOT NULL,
      'arrived', ${hasArrived("b", "a")},
      'leaves', coalesce(b.checkout, l.checkout)
    ) ORDER BY r.nr) AS rooms
    FROM website_rooms r LEFT JOIN bookings b USING (booking_id) LEFT JOIN logs l USING (booking_id) LEFT JOIN arrivals a USING (booking_id)
    WHERE r.website_id = w.id AND NOT r.removed
  ) r ON true`;

type Facts = { house: House; settings: WebsiteSettings; now: number };

function stateOf(cancelled: boolean, rooms: Room[], from: string, { house, now }: Facts): State {
  if (cancelled || !rooms.some((room) => room.there)) return "cancelled";
  if (rooms.every((room) => !room.leaves || Date.parse(room.leaves) <= now)) return "over";
  // Nobody can cancel a night that is over.
  return rooms.some((room) => room.arrived) || tonight(now, house.times) > from ? "inside" : "confirmed";
}

const totalOf = ({ rooms, ...booking }: { rooms: Room[]; type: string; plan: Plan }, { house, settings }: Facts): number =>
  addUp(house, rooms.flatMap((room) => Object.values(agreedPrices(settings, booking, room, room.from, room.to)))).total;

function toBooking({ status, ...row }: any, facts: Facts): Booking {
  const rooms: Room[] = row.rooms;
  const guests = rooms.reduce((sum, room) => sum + room.guests, 0);
  const from = rooms.map((room) => room.from).sort()[0];
  const to = rooms.map((room) => room.to).sort().reverse()[0];
  const typeName = facts.house.types.find(({ id }) => id === row.type)?.name ?? row.type;
  return { ...row, guests, from, to, typeName, state: stateOf(status === "cancelled", rooms, from, facts), total: totalOf(row, facts) };
}

async function readWhere(db: Db, where: string, values: unknown[], now = Date.now()): Promise<Booking[]> {
  const facts = { house: await readHouse(db), settings: await readSettings(db), now };
  const { rows } = await db.query(`${SELECT} WHERE ${where}`, values);
  return rows.map((row) => toBooking(row, facts));
}

export const readById = async (id: string, db: Db = pool): Promise<Booking | undefined> => (await readWhere(db, "w.id = $1", [id]))[0];

// ---- Booking

export type NewBooking = {
  id: string; // made by the guest's browser, so that sending twice can't book twice
  type: string;
  plan: Plan;
  from: string;
  to: string;
  guests: number;
  rooms: number;
  name: string;
  phone: string;
  email: string;
  arrival: string | null;
  company: string | null;
  gstin: string | null;
  pickUp: PickUp | null;
  offers: Offers | null; // null: no box, or an empty one that stayed empty
  offersText: string | null; // the words beside the box
  source: Source | null;
  expect: number; // the total the guest saw
  unchecked: boolean;
};

export type Refused = { ok: false; reason: "closed" | "taken" | "price" | "limit" | "not_found" | "inside" | "wait" | "code" | "email"; [more: string]: unknown };
export type Found = { ok: true; booking: ReturnType<typeof forGuest> };

export async function book(input: NewBooking, now = Date.now()): Promise<Found | Refused> {
  const done = await withTransaction((db) => bookOnce(db, input, now));
  if ("ok" in done) return done;
  if (done.changed) {
    // Two hours before check-in comes the same welcome email as for every guest.
    const { booking_id } = done.booking.rooms[0];
    priorityQueue.removeById(booking_id);
    priorityQueue.enqueue((await fetchBookingDetails(booking_id))[0]);
    tellStaffMealsChanged();
  }
  return { ok: true, booking: forGuest(done.booking) };
}

async function bookOnce(db: Db, input: NewBooking, now: number): Promise<{ booking: Booking; changed: boolean } | Refused> {
  await db.query("SET LOCAL lock_timeout = '10s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtext('website'))"); // website guests take turns

  const before = await sentBefore(db, input, now);
  if (before) {
    const changed = await correct(db, before, input);
    return { booking: changed ? ((await readById(before.id, db)) as Booking) : before, changed };
  }

  const stock = await readStock(db, now);
  const parts = partsOf(stock, input);
  if ("ok" in parts) return parts;
  // Nothing is paid in advance, so one guest can't block room after room.
  const open = await readWhere(db, "(w.phone = $1 OR w.email = $2) AND w.status = 'confirmed'", [input.phone, input.email], now);
  if (open.filter(({ state }) => state === "confirmed" || state === "inside").length >= stock.house.limits.openBookings) return { ok: false, reason: "limit" };

  const rooms = await claimRooms(db, stock, input);
  if (!rooms) return { ok: false, reason: "taken" };
  const code = await newCode(db);
  await db.query(
    `INSERT INTO website_bookings (id, code, key, type, plan, name, phone, email, arrival, company, gstin, unchecked, pick_up, offers, offers_text, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      input.id, code, randomBytes(18).toString("base64url"), input.type, input.plan, input.name, input.phone, input.email, input.arrival, input.company, input.gstin, input.unchecked,
      input.pickUp, input.offers, input.offersText, input.source,
    ]
  );
  await writeRows(db, input, code, rooms.map((room, index) => ({ room, ...parts[index] })), stock);
  await planEmails(db, input.id, ["booked", "booked_desk"]);
  return { booking: (await readWhere(db, "w.id = $1", [input.id], now))[0], changed: true };
}

// The guests of every room and what it costs, or why it can't be booked.
function partsOf(stock: Stock, input: NewBooking): Part[] | Refused {
  if (!isOpen(stock)) return { ok: false, reason: "closed" };
  const parts = divide(stock.settings, input.type, input.plan, input);
  if (!parts || freeRooms(stock, input.type, input.from, input.to).length < input.rooms) return { ok: false, reason: "taken" };
  const quote = quoteFor(stock.house, parts);
  return quote.total === input.expect ? parts : { ok: false, reason: "price", quote };
}

// Before the guest gets a code. Nothing is booked or held yet.
export async function whyNot(input: NewBooking, now: number): Promise<Refused | null> {
  if (await sentBefore(pool, input, now)) return null;
  const parts = partsOf(await readStock(pool, now), input);
  return "ok" in parts ? parts : null;
}

export async function isBooked({ id, email }: NewBooking): Promise<boolean> {
  const { rows } = await pool.query("SELECT 1 FROM website_bookings WHERE id = $1 AND email = $2", [id, email]);
  return rows.length > 0;
}

// The same booking once more: tapped twice, sent again after the internet was gone, or sent from a
// second tab.
async function sentBefore(db: Db, input: NewBooking, now: number): Promise<Booking | null> {
  const found = await readWhere(
    db,
    "w.id = $1 OR (w.phone = $2 AND w.email = $3 AND lower(w.name) = lower($4) AND w.status = 'confirmed' AND w.created_at > $5)",
    [input.id, input.phone, input.email, input.name, new Date(now - 30 * 60 * 1000)],
    now
  );
  const same = (one: Booking) =>
    one.type === input.type && one.plan === input.plan && one.guests === input.guests && one.rooms.length === input.rooms && one.from === input.from && one.to === input.to;
  const sent = found.find(({ id }) => id === input.id);
  // The page asks for a new number whenever the guest chooses something else.
  if (sent && !same(sent)) throw new BadInput("Please reload the page and book again.");
  return sent ?? found.find(same) ?? null;
}

// The answer to the first try got lost, and the guest corrected the name, the number or the email, or
// ordered a car, before trying again. Without this they would wait for an email that went to the wrong address.
// Whoever books once more in a second tab, because the car was forgotten, gets it too. But from there
// something is only added: nobody knows which of the two the guest filled in last.
async function correct(db: Db, booking: Booking, sent: NewBooking): Promise<boolean> {
  const { offers_text: offersText, ...kept } = booking;
  const missing = { arrival: kept.arrival ?? sent.arrival, company: kept.company ?? sent.company, gstin: kept.gstin ?? sent.gstin, pickUp: kept.pick_up ?? sent.pickUp };
  const input = kept.id === sent.id ? sent : { ...sent, ...missing, id: kept.id, name: kept.name, unchecked: kept.unchecked, offers: kept.offers, offersText };
  const { id, name, phone, email, arrival, company, gstin, pickUp, offers } = input;
  const slip = [
    booking.name !== name, booking.phone !== phone, booking.email !== email, booking.arrival !== arrival, booking.company !== company, booking.gstin !== gstin,
    booking.pick_up?.name !== pickUp?.name, booking.offers !== offers,
  ];
  if (booking.state !== "confirmed" || !slip.some(Boolean)) return false;
  const rooms = booking.rooms.map(({ booking_id }) => booking_id);
  const unchecked = booking.email === email ? booking.unchecked : input.unchecked;
  await db.query(
    `UPDATE website_bookings SET name = $2, phone = $3, email = $4, arrival = $5, company = $6, gstin = $7, unchecked = $8, pick_up = $9, offers = $10, offers_text = $11
     WHERE id = $1`,
    [id, name, phone, email, arrival, company, gstin, unchecked, pickUp, offers, input.offersText]
  );
  await db.query("UPDATE bookings SET guest_name = $2, guest_phone = $3, additional_info = $4 WHERE booking_id = ANY($1)", [rooms, name, phone, wishes({ ...input, unchecked })]);
  await db.query("UPDATE bookings SET guest_email = $2 WHERE booking_id = $1", [rooms[0], email]);
  await rememberGuest(db, email, input);
  await planEmails(db, id, ["booked", "booked_desk"]);
  return true;
}

// The desk takes the same lock before it adds or moves somebody. After it, nobody else can slip in.
async function claimRooms(db: Db, stock: Stock, { type, from, to, rooms }: NewBooking): Promise<string[] | null> {
  const claimed: string[] = [];
  const { checkin, checkout } = hoursOf(from, to, stock.now, stock.house.times);
  for (const room of freeRooms(stock, type, from, to)) {
    await lockRoom(room, db);
    const { rows } = await db.query("SELECT 1 FROM bookings WHERE room = $1 AND checkin < $3 AND checkout > $2 LIMIT 1", [room, checkin, checkout]);
    if (rows.length === 0) claimed.push(room);
    if (claimed.length === rooms) return claimed;
  }
  return null;
}

// Letters and digits that can't be mixed up on the phone. No vowels, so it never spells a word.
const SIGNS = "23456789BCDFGHJKMNPQRSTVWXZ";
async function newCode(db: Db): Promise<string> {
  for (;;) {
    const code = Array.from({ length: 5 }, () => SIGNS[randomInt(SIGNS.length)]).join("");
    // Never only digits, or a phone number in Remarks could be taken for it.
    if (!/\d/.test(code) || !/[A-Z]/.test(code)) continue;
    const { rows } = await db.query("SELECT 1 FROM website_bookings WHERE code = $1", [code]);
    if (rows.length === 0) return code;
  }
}

// What the desk sees.
async function writeRows(db: Db, input: NewBooking, code: string, rooms: (Part & { room: string })[], { house, now }: Stock) {
  const { checkin, checkout } = hoursOf(input.from, input.to, now, house.times);
  for (const [index, { room, guests, prices }] of rooms.entries()) {
    const booking_id = randomUUID();
    const remarks = [
      `Website ${code}`,
      rooms.length > 1 && `room ${index + 1} of ${rooms.length}`,
      whoSleeps(house, input.type, [guests]),
      input.plan === "breakfast" && "breakfast included",
      toCollect(house, prices),
    ];
    // Only the first room carries the email, or every email about the stay would come once per room.
    const email = index === 0 ? input.email : noEmail();
    await db.query("INSERT INTO website_rooms (booking_id, website_id, nr, room, guests, prices, check_in, check_out) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)", [
      booking_id, input.id, index + 1, room, guests, JSON.stringify(prices), input.from, input.to,
    ]);
    await addBooking(
      {
        booking_id, checkin, checkout, email, room,
        meal_veg: 0,
        meal_non_veg: 0,
        breakfast: input.plan === "breakfast" ? guests : 0,
        remarks: remarks.filter(Boolean).join(", "),
        additional: wishes(input),
        name: input.name,
        phone: input.phone,
        company: "WEBSITE",
      },
      db as PoolClient
    );
    await rememberGuest(db, email, input);
  }
}

const wishes = ({ arrival, pickUp, company, gstin, unchecked }: NewBooking): string =>
  [
    arrival && `Arrives ${arrival}`,
    pickUp && `Pick-up: ${pickUp.name}, Rs ${pickUp.price.toLocaleString("en-IN")} extra`,
    company && `GST invoice: ${company}, ${gstin}`,
    unchecked && "Email not checked, please call",
  ]
    .filter(Boolean)
    .join(". ");

// Somebody we know keeps the details the desk has saved. A stranger could type any email.
const rememberGuest = (db: Db, email: string, { name, phone }: NewBooking) =>
  db.query("INSERT INTO guests (email, name, phone, company, vessel, rank, id) VALUES ($1, $2, $3, 'WEBSITE', '', '', '') ON CONFLICT (email) DO NOTHING", [email, name, phone]);

// ---- What the guest sees. Never the room number: the desk may still change it.

export const forGuest = ({ code, key, state, type, typeName, plan, guests, rooms, from, to, name, phone, email, total, pick_up }: Booking) => ({
  code, key, state, type, typeName, plan, guests, rooms: rooms.length, from, to, name, phone, email, total, pickUp: pick_up ?? undefined,
});

export async function openBooking(code: string, key: string): Promise<Found | Refused> {
  const [booking] = await readWhere(pool, "w.code = $1 AND w.key = $2", [code, key]);
  return booking ? { ok: true, booking: forGuest(booking) } : { ok: false, reason: "not_found" };
}

const lastTen = (phone: string) => phone.replace(/\D/g, "").slice(-10);

// Doesn't say whether the code or the number was wrong.
export async function findBooking(code: string, phone: string): Promise<Found | Refused> {
  const [booking] = await readWhere(pool, "w.code = $1", [code]);
  return booking && lastTen(booking.phone) === lastTen(phone) ? { ok: true, booking: forGuest(booking) } : { ok: false, reason: "not_found" };
}

// ---- Cancelling

export async function cancelAsGuest(code: string, key: string): Promise<Found | Refused> {
  const { rows } = await pool.query("SELECT id FROM website_bookings WHERE code = $1 AND key = $2", [code, key]);
  if (!rows[0]) return { ok: false, reason: "not_found" };
  const booking = await cancel(rows[0].id, "guest");
  return booking.state === "cancelled" ? { ok: true, booking: forGuest(booking) } : { ok: false, reason: "inside" };
}

export async function cancelAsDesk(code: string): Promise<void> {
  const { rows } = await pool.query("SELECT id FROM website_bookings WHERE code = $1", [code]);
  if (!rows[0]) throw new BadInput("This booking is not there any more. Please reload the page.");
  const booking = await cancel(rows[0].id, "desk");
  if (booking.state !== "cancelled") throw new BadInput("This stay is over, so it can't be cancelled any more.");
}

// A guest can cancel until they arrive, the desk until the stay is over. Once more changes nothing.
async function cancel(id: string, by: "guest" | "desk"): Promise<Booking> {
  const { booking, gone } = await withTransaction(async (db) => {
    await db.query("SELECT 1 FROM website_bookings WHERE id = $1 FOR UPDATE", [id]);
    // Waits for somebody who is checking in or changing the stay at this very moment.
    await db.query("SELECT 1 FROM bookings WHERE booking_id IN (SELECT booking_id FROM website_rooms WHERE website_id = $1) ORDER BY booking_id FOR UPDATE", [id]);
    const before = (await readById(id, db)) as Booking;
    if (before.state === "cancelled" || before.state === "over" || (by === "guest" && before.state !== "confirmed")) return { booking: before, gone: [] };

    const gone = before.rooms.map(({ booking_id }) => booking_id);
    for (const booking_id of gone) await db.query(deleteMealsOfBooking, [booking_id]);
    await db.query("DELETE FROM bookings WHERE booking_id = ANY($1)", [gone]);
    await db.query("UPDATE website_bookings SET status = 'cancelled', cancelled_by = $2, cancelled_at = now() WHERE id = $1", [id, by]);
    await planEmails(db, id, ["cancelled", "cancelled_desk"]);
    return { booking: (await readById(id, db)) as Booking, gone };
  });
  for (const booking_id of gone) {
    priorityQueue.removeById(booking_id);
    // A trip without its guest would only confuse the driver. The booking itself is gone either way.
    await deleteMovementByBookingIdService(booking_id).catch((error) => console.error("A trip of a cancelled stay is left:", error));
  }
  if (gone.length > 0) tellStaffMealsChanged();
  return booking;
}

// ---- For the desk

export async function listBookings(now = Date.now()) {
  const lately = addDays(dayOf(now), -30);
  const bookings = await readWhere(pool, "EXISTS (SELECT 1 FROM website_rooms x WHERE x.website_id = w.id AND x.check_out >= $1)", [lately], now);
  return bookings
    .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
    .map(({ id, key, rooms, pick_up, ...booking }) => ({ ...booking, pickUp: pick_up?.name ?? null, arrived: rooms.some(({ arrived }) => arrived), rooms: rooms.map(({ room }) => room) }));
}
