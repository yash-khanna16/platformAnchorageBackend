// The guest's side of a meal: type the room number, tap the name, show the green page.
//
// Anybody can type a room number, so it gives out short names only, and only around a meal.
import { randomUUID } from "crypto";
import pool, { withTransaction } from "../../db";
import { tellStaffMealsChanged } from "../../socket";
import { oncePerPerson, personKey, shortNames } from "../ordering/guest";
import { clock, MINUTE } from "../ordering/hours";
import { readFreeOffer } from "../ordering/menu";
import { getOrderingSettings } from "../ordering/settings";
import { cameAt, Cell, countOf, DayList, Db, Guest, readDay, takeTurns, tick } from "./list";
import { Meal, nextServing, Serving, servingAt } from "./times";

const servingNow = async (at: number) => servingAt((await getOrderingSettings()).buffets, at);

// What the page can say before anybody typed a room.
export async function mealNow(at = Date.now()) {
  const { buffets } = await getOrderingSettings();
  const now = servingAt(buffets, at);
  const next = now ? null : nextServing(buffets, at);
  return {
    now: now && { meal: now.meal, hours: at < now.from ? `from ${clock(now.from)}` : `until ${clock(now.to)}` },
    next: next && { meal: next.meal, from: clock(next.from) },
  };
}

type Eater = Guest & { id: string; short: string; cell: Cell };

function eatersIn(room: string, list: DayList, { meal, from, to }: Serving): Eater[] {
  const here = list.guests
    .filter((guest) => guest.room === room.trim() && guest.checkin.getTime() < to && guest.checkout.getTime() > from)
    // One person can have two bookings by mistake. Then the one with a plate counts.
    .sort((a, b) => countOf(b.meals[meal]) - countOf(a.meals[meal]));
  const people = oncePerPerson(here);
  const names = shortNames(people);
  return people.map((guest, index) => ({ ...guest, id: personKey(guest), short: names[index], cell: guest.meals[meal] }));
}

// Everybody in the room while a meal is on. Null between the meals, and for a room whose guests
// arrived after this meal or leave before it: they are no wrong number.
export async function whoEats(room: string, at = Date.now()) {
  const serving = await servingNow(at);
  if (!serving) return null;
  const list = await readDay(serving.day, at);
  const eaters = eatersIn(room, list, serving);
  if (eaters.length === 0 && list.guests.some((guest) => guest.room === room.trim() && guest.checkout.getTime() > at)) return null;
  return {
    meal: serving.meal,
    people: eaters
      .sort((a, b) => a.short.localeCompare(b.short))
      .map(({ id, short, cell }) => ({ id, name: short, planned: countOf(cell) > 0, came: cameAt(cell.came, serving) })),
  };
}

// ---- One guest

type Who = { room: string; person: string; phone: string }; // phone: a random key, to know the same phone again
type Found = { guest: Eater; serving: Serving; list: DayList; at: number; db: Db };

// The green page has a button with the free dish of the menu. The meal counts without it, so nothing
// that goes wrong here may reach the guest.
async function withOffer(answer: object, { booking_id, room }: Pick<Guest, "booking_id" | "room">) {
  const offer = await readFreeOffer(booking_id, room).catch((error) => console.log("No offer on the green page:", error));
  return offer ? { ...answer, offer } : answer;
}

// Finds the guest, and does the work while nobody else changes this day.
async function forEater({ room, person }: Who, work: (found: Found) => Promise<object>) {
  const at = Date.now();
  const serving = await servingNow(at);
  if (!serving) return { ok: false, reason: "closed" };
  let eater: Eater | undefined;
  const done = await withTransaction(async (db) => {
    await takeTurns(serving.day, db);
    const list = await readDay(serving.day, at, db);
    eater = eatersIn(room, list, serving).find(({ id }) => id === person);
    return eater ? work({ guest: eater, serving, list, at, db }) : { ok: false, reason: "gone" };
  });
  tellStaffMealsChanged();
  return eater && isGreen(done) ? withOffer(done, eater) : done; // after the transaction, so that nobody waits for it
}

// What the green page shows. `ago` is how long the meal is marked already, in ms.
const green = (meal: Meal, { veg, nonveg }: { veg: number; nonveg: number }, ago = 0) => ({ ok: true, meal, veg, nonveg, ago });
const isGreen = (answer: object) => "veg" in answer;

// The first answer can get lost on the way, so for a while the same phone gets its green page again.
const SAME_PHONE = 10 * MINUTE;

async function stamp({ guest, serving, list, at, db }: Found, phone: string) {
  const { cell } = guest;
  if (cell.came) {
    const ago = at - cell.came.getTime();
    if (cell.phone === phone && ago < SAME_PHONE) return green(serving.meal, cell, ago);
    return { ok: false, reason: "already", meal: serving.meal, at: cameAt(cell.came, serving) };
  }
  if (countOf(cell) === 0) return { ok: false, reason: "not_planned" };
  await tick(list, serving.meal, guest.booking_id, { came: true, at: new Date(at), by: "guest", phone }, db);
  return green(serving.meal, cell);
}

export const come = (who: Who) => forEater(who, (found) => stamp(found, who.phone));

// The button is there for two minutes. The third is for a slow phone.
const UNDO = 3 * MINUTE;

export const undoCome = (who: Who) =>
  forEater(who, async ({ guest, serving, list, at, db }) => {
    const { came, phone } = guest.cell;
    if (came && (phone !== who.phone || at - came.getTime() > UNDO)) return { ok: false, reason: "late" };
    if (came) await tick(list, serving.meal, guest.booking_id, { came: false, at: new Date(at), by: "guest", phone: who.phone }, db);
    return { ok: true };
  });

// ---- Not on the list: the front desk is asked

export const ASKING_ENDS = 10 * MINUTE;
const refused = { ok: false, reason: "refused" };

// So that nobody can keep the front desk busy with it.
const PER_GUEST = 3;
const PER_PHONE = 6;
const AT_ONCE = 10;

export const askDesk = (who: Who, kind: "veg" | "nonveg") =>
  forEater(who, async (found) => {
    const { guest, serving, at, db } = found;
    // Marked or put on the list while the guest was choosing.
    if (guest.cell.came || countOf(guest.cell) > 0) return stamp(found, who.phone);

    const { rows } = await db.query("SELECT id, booking_id, phone, answer, asked_at FROM meal_requests WHERE day = $1 AND meal = $2", [serving.day, serving.meal]);
    const open = rows.filter((one) => !one.answer && one.asked_at.getTime() > at - ASKING_ENDS);
    const mine = open.find((one) => one.booking_id === guest.booking_id);
    if (mine) {
      await db.query("UPDATE meal_requests SET kind = $2, phone = $3 WHERE id = $1", [mine.id, kind, who.phone]);
      return { ok: true, id: mine.id };
    }
    const times = (key: "booking_id" | "phone", value: string) => rows.filter((one) => one[key] === value).length;
    if (open.length >= AT_ONCE || times("booking_id", guest.booking_id) >= PER_GUEST || times("phone", who.phone) >= PER_PHONE) return refused;

    const id = randomUUID();
    await db.query(
      "INSERT INTO meal_requests (id, booking_id, day, meal, kind, phone, asked_at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [id, guest.booking_id, serving.day, serving.meal, kind, who.phone, new Date(at)]
    );
    return { ok: true, id };
  });

// The guest's page asks this every few seconds.
export async function readAnswer(id: string) {
  const { rows } = await pool.query("SELECT booking_id, to_char(day, 'YYYY-MM-DD') AS day, meal, kind, answer, asked_at FROM meal_requests WHERE id = $1", [id]);
  const request = rows[0];
  if (!request) return refused;
  if (!request.answer && request.asked_at.getTime() > Date.now() - ASKING_ENDS) return { ok: false, reason: "waiting" };
  if (request.answer !== "added") return refused;
  const guest = (await readDay(request.day)).guests.find((one) => one.booking_id === request.booking_id);
  const answer = green(request.meal, guest?.meals[request.meal as Meal] ?? { veg: request.kind === "veg" ? 1 : 0, nonveg: request.kind === "nonveg" ? 1 : 0 });
  return guest ? withOffer(answer, guest) : answer;
}

export async function stopAsking(id: string) {
  await pool.query("UPDATE meal_requests SET answer = 'cancelled', answered_at = $2 WHERE id = $1 AND answer IS NULL", [id, new Date()]);
  tellStaffMealsChanged();
  return { ok: true };
}
