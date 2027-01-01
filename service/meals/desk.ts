// The front desk's side of the meal list: Manage Meals, and what shows on every other staff page.
import type { PoolClient } from "pg";
import pool, { withTransaction } from "../../db";
import { tellStaffMealsChanged } from "../../socket";
import { clock, DAY, dayOf, MINUTE, startOfDay } from "../ordering/hours";
import { getOrderingSettings } from "../ordering/settings";
import { ASKING_ENDS } from "./buffet";
import { cameAt, changesSince, countOf, DayList, everyCell, EXTRA, Guest, Mark, nameOf, Plates, readDay, saveExtras, saveMark, savePlates, takeTurns, tick } from "./list";
import { Meal, MEALS, timesOn } from "./times";

// ---- The page

const statusOf = ({ checkin, checkout }: Guest, at: number) =>
  checkout.getTime() < at ? "Expired" : checkin.getTime() > at ? "Upcoming" : "Active";

// "Arrives 6:30 pm", if that is on this day.
function lineOf({ checkin, checkout }: Guest, day: string, at: number): string {
  const [from, to] = [checkin.getTime(), checkout.getTime()];
  if (dayOf(from) === day && from > at) return `Arrives ${clock(from, true)}`;
  if (dayOf(to) === day) return `${to <= at ? "Left" : "Leaves"} ${clock(to, true)}`;
  return dayOf(from) === day ? `Arrived ${clock(from, true)}` : "";
}

async function readMeal(list: DayList, meal: Meal, at: number) {
  const span = list.times[meal];
  const told = list.told[meal];
  const begun = span ? at >= span.from : list.day < dayOf(at);
  const somebodyCame = everyCell(list, meal).some((cell) => cell.came && countOf(cell) > 0);
  return {
    told: told && clock(told.at.getTime(), true),
    changed: begun ? [] : await changesSince(list, meal, at),
    // As long as nobody ticked it, the tick stays also during the meal: it confirms the numbers.
    canTell: !!span && list.day >= dayOf(at - DAY) && !(begun && told),
    canCome: begun && (!!told || somebodyCame || (!!span && at < span.to)),
  };
}

export async function readDesk(day: string, at = Date.now()) {
  const list = await readDay(day, at);
  const meals = { breakfast: await readMeal(list, "breakfast", at), lunch: await readMeal(list, "lunch", at), dinner: await readMeal(list, "dinner", at) };
  const cells = (of: (meal: Meal) => Plates & Mark & { state: string }) =>
    Object.fromEntries(
      MEALS.map((meal) => {
        const { veg, nonveg, came, state } = of(meal);
        // Once the kitchen knows and the meal is on, there is nothing left to decide.
        return [meal, { veg, nonveg, state: meals[meal].canTell ? state : "decided", came: cameAt(came, list.times[meal]) }];
      })
    );
  return {
    day,
    meals,
    extras: cells((meal) => ({ ...list.extras[meal], state: "decided" })),
    guests: list.guests.map((guest) => ({
      booking_id: guest.booking_id,
      room: guest.room,
      name: guest.name,
      company: guest.company,
      status: statusOf(guest, at),
      line: lineOf(guest, day, at),
      meals: cells((meal) => guest.meals[meal]),
    })),
  };
}

// ---- What the desk does there. Everything answers with the day as it is now.

async function change(day: string, work: (list: DayList, db: PoolClient) => Promise<unknown>) {
  await withTransaction(async (db) => {
    await takeTurns(day, db);
    await work(await readDay(day, Date.now(), db), db);
  });
  tellStaffMealsChanged();
  return readDesk(day);
}

type Seen = Plates & { booking_id: string };

export const setPlates = (day: string, plates: (Seen & { meal: Meal })[]) =>
  change(day, async (list, db) => {
    for (const meal of MEALS) {
      const these = plates.filter((one) => one.meal === meal);
      const extras = these.find((one) => one.booking_id === EXTRA);
      if (extras) await saveExtras(day, meal, extras, db);
      // A booking that was deleted meanwhile has nothing to save.
      await savePlates(day, meal, these.filter((one) => list.guests.some((guest) => guest.booking_id === one.booking_id)), db);
    }
  });

// "Kitchen informed". The desk told what stood on that screen, so exactly those numbers are confirmed.
// If somebody else changed one at the same moment, that change stays, and the page shows the difference.
export const tellKitchen = (day: string, meal: Meal, seen: Seen[], by: string) =>
  change(day, async (list, db) => {
    const told: Record<string, Plates & { who: string }> = {};
    const confirmed: Seen[] = [];
    for (const one of seen) {
      const guest = list.guests.find(({ booking_id }) => booking_id === one.booking_id);
      if (!guest && one.booking_id !== EXTRA) continue;
      if (guest && ["suggested", "new"].includes(guest.meals[meal].state)) confirmed.push(one);
      if (countOf(one) > 0) told[one.booking_id] = { who: guest ? nameOf(guest) : "Extra plates", veg: one.veg, nonveg: one.nonveg };
    }
    await savePlates(day, meal, confirmed, db);
    await db.query(
      `INSERT INTO meal_told (day, meal, told_at, told_by, plates) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (day, meal) DO UPDATE SET told_at = EXCLUDED.told_at, told_by = EXCLUDED.told_by, plates = EXCLUDED.plates`,
      [day, meal, new Date(), by, JSON.stringify(told)]
    );
  });

// The numbers stay.
export const untellKitchen = (day: string, meal: Meal) =>
  change(day, (_list, db) => db.query("DELETE FROM meal_told WHERE day = $1 AND meal = $2", [day, meal]));

export const setCame = (day: string, meal: Meal, booking_id: string, came: boolean, by: string) =>
  change(day, (list, db) => tick(list, meal, booking_id, { came, at: new Date(), by }, db));

// ---- What shows on every staff page

// How long before a meal the kitchen should know. Breakfast is told the evening before.
const HOUR = 60 * MINUTE;
const REMIND: Record<Meal, number> = { breakfast: 10 * HOUR, lunch: HOUR, dinner: HOUR };
// It reminds only a desk that uses the list: the kitchen was informed here today or yesterday.
const inUseSince = (at: number) => new Date(startOfDay(at) - DAY);

// Guests at the buffet who ask to be added, and a reminder if the kitchen doesn't know the list yet.
export async function readNews(at = Date.now()) {
  const lists = new Map<string, Promise<DayList>>();
  const listOf = (day: string) => lists.get(day) ?? lists.set(day, readDay(day, at)).get(day)!;

  const { rows } = await pool.query(
    `SELECT id, booking_id, to_char(day, 'YYYY-MM-DD') AS day, meal, kind FROM meal_requests
     WHERE answer IS NULL AND asked_at > $1 ORDER BY asked_at`,
    [new Date(at - ASKING_ENDS)]
  );
  const requests = [];
  for (const { id, booking_id, day, meal, kind } of rows) {
    const guest = (await listOf(day)).guests.find((one) => one.booking_id === booking_id);
    if (guest) requests.push({ id, meal, kind, room: guest.room, name: guest.name, company: guest.company, line: lineOf(guest, day, at) });
  }

  return { requests, reminder: await reminderAt(at, listOf) };
}

async function reminderAt(at: number, listOf: (day: string) => Promise<DayList>) {
  const { rowCount } = await pool.query("SELECT 1 FROM meal_told WHERE told_at >= $1 LIMIT 1", [inUseSince(at)]);
  if (!rowCount) return null;
  const { buffets } = await getOrderingSettings();
  for (const day of [dayOf(at), dayOf(at + DAY)]) {
    const times = timesOn(buffets, day);
    for (const meal of MEALS) {
      const span = times[meal];
      if (!span || at < span.from - REMIND[meal] || at >= span.to) continue;
      const list = await listOf(day);
      const undecided = everyCell(list, meal).some((cell) => cell.state === "new");
      if (!list.told[meal]) {
        if (undecided || everyCell(list, meal).some((cell) => countOf(cell) > 0)) return { day, meal, changed: false };
      } else if (at < span.from && (undecided || (await changesSince(list, meal, at)).length > 0)) {
        return { day, meal, changed: true };
      }
    }
  }
  return null;
}

// The first answer counts. If the guest gave up meanwhile, nothing is added.
export async function answerRequest(id: string, add: boolean, by: string) {
  const at = new Date();
  await withTransaction(async (db) => {
    // The day's turn first, as everywhere else. A guest who asks again at this moment has it, and
    // changes the same question.
    const asked = await db.query("SELECT to_char(day, 'YYYY-MM-DD') AS day FROM meal_requests WHERE id = $1", [id]);
    if (!asked.rows[0]) return;
    await takeTurns(asked.rows[0].day, db);
    const { rows } = await db.query(
      `UPDATE meal_requests SET answer = $2, answered_at = $3, answered_by = $4
       WHERE id = $1 AND answer IS NULL AND asked_at > $5
       RETURNING booking_id, to_char(day, 'YYYY-MM-DD') AS day, meal, kind, phone`,
      [id, add ? "added" : "refused", at, by, new Date(at.getTime() - ASKING_ENDS)]
    );
    if (!rows[0] || !add) return;
    const { booking_id, day, meal, kind, phone } = rows[0];
    const guest = (await readDay(day, at.getTime(), db)).guests.find((one) => one.booking_id === booking_id);
    if (!guest) return;
    // Somebody may have put the guest on the list by hand meanwhile. Then that number stays.
    if (countOf(guest.meals[meal as Meal]) === 0) {
      await savePlates(day, meal, [{ booking_id, veg: kind === "veg" ? 1 : 0, nonveg: kind === "nonveg" ? 1 : 0 }], db);
    }
    await saveMark(day, meal, booking_id, { came: true, at, by, phone }, db);
  });
  tellStaffMealsChanged();
  return readNews();
}
