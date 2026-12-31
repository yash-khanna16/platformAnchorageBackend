// Who eats what on one day, for Manage Meals, the buffet and the caretakers.
//
// A number is decided once somebody confirmed it. Until then the last decided day of the guest is
// suggested. A suggestion is never saved by itself, because the charts count "meals" as eaten.
import type { PoolClient } from "pg";
import pool from "../../db";
import { guestCompany, guestName } from "../../models/guestDetailsSql";
import { clock, DAY, dayOf, MINUTE, startOfDay } from "../ordering/hours";
import { getOrderingSettings } from "../ordering/settings";
import { Meal, MEALS, Span, timesOn } from "./times";

export type Db = Pick<PoolClient, "query">;
export type Plates = { veg: number; nonveg: number };
export type Mark = { came: Date | null; phone: string | null };
// new: nobody knows yet if this guest eats. none: not here for this meal, so there is nothing to ask.
export type Cell = Plates & Mark & { state: "decided" | "suggested" | "new" | "none" };
export type Guest = { booking_id: string; room: string; name: string; company: string; checkin: Date; checkout: Date; meals: Record<Meal, Cell> };
type Told = { at: Date; plates: Record<string, Plates & { who: string }> };
export type DayList = {
  day: string;
  times: Record<Meal, Span | null>;
  guests: Guest[];
  extras: Record<Meal, Plates & Mark>; // plates without a name
  told: Record<Meal, Told | null>; // "Kitchen informed"
};

export const EXTRA = "extra"; // in place of a booking
export const countOf = ({ veg, nonveg }: Plates) => veg + nonveg;
const LOOK_BACK = 15; // days

const eachMeal = <T>(work: (meal: Meal) => T) => ({ breakfast: work("breakfast"), lunch: work("lunch"), dinner: work("dinner") });

const stays = `(
  SELECT booking_id, room, checkin, checkout, guest_email, guest_name, guest_company, breakfast FROM bookings
  UNION ALL SELECT booking_id, room, checkin, checkout, guest_email, guest_name, guest_company, breakfast FROM logs
)`;
// A company's guests eat as agreed with the company. What a guest of the website booked, only the booking knows.
const paidBreakfast = "CASE WHEN s.guest_company = 'WEBSITE' AND s.breakfast > 0 THEN ', breakfast included' ELSE '' END";

type Stay = Omit<Guest, "meals"> & { changed_room: boolean };
type MealRow = { booking_id: string; day: string; decided: string[]; [count: string]: any };

const platesIn = (row: MealRow, meal: Meal): Plates => ({ veg: row[`${meal}_veg`] ?? 0, nonveg: row[`${meal}_nonveg`] ?? 0 });
// The booking pages of before this list save a count without saying that it is decided.
const isDecided = (row: MealRow, meal: Meal) => row.decided.includes(meal) || countOf(platesIn(row, meal)) > 0;

// All bookings of one stay. After a room change the time before it is a booking of its own, which
// ended at that moment and holds the meals until then (see editBookingData in guestservice.ts).
function wholeStay(stay: Stay, all: Stay[]): Stay[] {
  const minute = (time: Date) => Math.floor(time.getTime() / 60000);
  const parts = [stay];
  for (;;) {
    const { checkin, name } = parts[parts.length - 1];
    const before = all.find((one) => one.changed_room && minute(one.checkout) === minute(checkin) && one.name === name && !parts.includes(one));
    if (!before) return parts;
    parts.push(before);
  }
}

export async function readDay(day: string, at = Date.now(), db: Db = pool): Promise<DayList> {
  const { buffets } = await getOrderingSettings(db);
  const times = timesOn(buffets, day);

  const all: Stay[] = (
    await db.query(
      `SELECT s.booking_id, coalesce(trim(s.room), '') AS room, s.checkin, s.checkout,
         coalesce(trim(${guestName("s", "g")}), '') AS name, coalesce(${guestCompany("s", "g")}, '') || ${paidBreakfast} AS company,
         extract(second FROM s.checkout) > 0 AS changed_room -- the forms save whole minutes
       FROM ${stays} s LEFT JOIN guests g ON g.email = s.guest_email
       WHERE s.checkin < $1::date + 1 AND s.checkout >= $1::date - $2::int`,
      [day, LOOK_BACK]
    )
  ).rows;
  const saved: MealRow[] = (
    await db.query(
      `SELECT booking_id, to_char(date, 'YYYY-MM-DD') AS day, decided, ${MEALS.map((meal) => `${meal}_veg, ${meal}_nonveg`).join(", ")}
       FROM meals WHERE date <= $1::date AND date >= $1::date - $2::int ORDER BY date DESC`,
      [day, LOOK_BACK]
    )
  ).rows;
  const marks = (await db.query("SELECT meal, booking_id, came_at, phone FROM meal_marks WHERE day = $1", [day])).rows;
  const extras = (await db.query("SELECT meal, veg, nonveg FROM meal_extras WHERE day = $1", [day])).rows;
  const told = (await db.query("SELECT meal, told_at, plates FROM meal_told WHERE day = $1", [day])).rows;

  const mark = (meal: Meal, booking_id: string): Mark => {
    const found = marks.find((one) => one.meal === meal && one.booking_id === booking_id);
    return { came: found?.came_at ?? null, phone: found?.phone ?? null };
  };

  const start = startOfDay(Date.parse(day));
  // On the day of a room change the guest is listed once, with the new room.
  const isListed = (stay: Stay) =>
    stay.checkout.getTime() >= start &&
    !(stay.changed_room && dayOf(stay.checkout.getTime()) === day && !saved.some((row) => row.booking_id === stay.booking_id && row.day === day));

  // Older days stay as they were written down. Yesterday can still be completed.
  const suggest = day >= dayOf(at - DAY);

  function plates(stay: Stay, rows: MealRow[], arrived: string, meal: Meal): Plates & Pick<Cell, "state"> {
    const last = rows.find((row) => isDecided(row, meal));
    if (last?.day === day) return { ...platesIn(last, meal), state: "decided" };
    const span = times[meal];
    const none = { veg: 0, nonveg: 0 };
    if (!suggest || !span || stay.checkin.getTime() >= span.to || stay.checkout.getTime() <= span.from) return { ...none, state: "none" };
    // A zero on the day of arrival can mean that the guest came too late for it, so it is asked about again.
    if (!last || (countOf(platesIn(last, meal)) === 0 && last.day === arrived)) return { ...none, state: "new" };
    return { ...platesIn(last, meal), state: "suggested" };
  }

  const guests = all.filter(isListed).map((stay): Guest => {
    const { changed_room, ...guest } = stay;
    const parts = wholeStay(stay, all);
    const rows = saved.filter((row) => parts.some((part) => part.booking_id === row.booking_id));
    const arrived = dayOf(parts[parts.length - 1].checkin.getTime());
    return { ...guest, meals: eachMeal((meal) => ({ ...plates(stay, rows, arrived, meal), ...mark(meal, stay.booking_id) })) };
  });
  guests.sort((a, b) => a.room.localeCompare(b.room, "en", { numeric: true }) || a.name.localeCompare(b.name));

  return {
    day,
    times,
    guests,
    extras: eachMeal((meal) => {
      const { veg = 0, nonveg = 0 } = extras.find((one) => one.meal === meal) ?? {};
      return { veg, nonveg, ...mark(meal, EXTRA) };
    }),
    told: eachMeal((meal) => {
      const found = told.find((one) => one.meal === meal);
      return found ? { at: found.told_at, plates: found.plates } : null;
    }),
  };
}

export const everyCell = (list: DayList, meal: Meal) => [{ ...list.extras[meal], state: "decided" }, ...list.guests.map((guest) => guest.meals[meal])];

// When a guest came. Empty if it was ticked long after the meal, because then nobody knows.
export function cameAt(came: Date | null, span: Span | null): string | null {
  if (!came) return null;
  const at = came.getTime();
  return span && at >= span.from - 60 * MINUTE && at < span.to + 60 * MINUTE ? clock(at, true) : "";
}

// ---- What changed since the kitchen was told

export type Change = Plates & { who: string };

// "left 5:10 pm", so that nobody has to look up why.
function reason(stay: Pick<Stay, "checkin" | "checkout"> | undefined, since: Date, meal: Span | null, at: number): string {
  if (!stay) return ", booking deleted";
  const [checkin, checkout] = [stay.checkin.getTime(), stay.checkout.getTime()];
  const when = (time: number) => (dayOf(time) === dayOf(at) ? clock(time, true) : shortDay(dayOf(time)));
  if (checkout <= at) return ` left ${when(checkout)}`;
  if (checkin > at) return ` arrives ${when(checkin)}`;
  if (checkin > since.getTime()) return ` arrived ${when(checkin)}`;
  if (meal && checkout <= meal.from) return ` leaves ${when(checkout)}`;
  return "";
}

// "29 Dec"
export const shortDay = (day: string) => new Date(day).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export const nameOf = ({ room, name }: Pick<Guest, "room" | "name">) => `${room} ${name}`.trim();

export async function changesSince(list: DayList, meal: Meal, at = Date.now(), db: Db = pool): Promise<Change[]> {
  const told = list.told[meal];
  if (!told) return [];
  const none = { veg: 0, nonveg: 0 };
  const less = (now: Plates, before: Plates = none): Plates => ({ veg: now.veg - before.veg, nonveg: now.nonveg - before.nonveg });

  const changes: Change[] = [{ who: "Extra plates", ...less(list.extras[meal], told.plates[EXTRA]) }];
  for (const guest of list.guests) {
    changes.push({ who: nameOf(guest) + reason(guest, told.at, list.times[meal], at), ...less(guest.meals[meal], told.plates[guest.booking_id]) });
  }
  // Told to the kitchen, and not on this day's list any more: the dates changed, or the booking was deleted.
  const gone = Object.keys(told.plates).filter((id) => id !== EXTRA && !list.guests.some((guest) => guest.booking_id === id));
  if (gone.length > 0) {
    const { rows } = await db.query(`SELECT booking_id, checkin, checkout FROM ${stays} s WHERE booking_id = ANY($1)`, [gone]);
    for (const id of gone) {
      const stay = rows.find((row) => row.booking_id === id);
      changes.push({ who: told.plates[id].who + reason(stay, told.at, list.times[meal], at), ...less(none, told.plates[id]) });
    }
  }
  return changes.filter(({ veg, nonveg }) => veg !== 0 || nonveg !== 0);
}

// ---- Writing. Everything for one day takes turns, so two phones never see half of each other's work.

export const takeTurns = (day: string, db: Db) => db.query("SELECT pg_advisory_xact_lock(hashtext('meals ' || $1))", [day]);

export async function savePlates(day: string, meal: Meal, plates: (Plates & { booking_id: string })[], db: Db) {
  if (plates.length === 0) return;
  const others = MEALS.filter((other) => other !== meal).flatMap((other) => [`${other}_veg`, `${other}_nonveg`]);
  await db.query(
    `INSERT INTO meals (booking_id, date, ${meal}_veg, ${meal}_nonveg, ${others.join(", ")}, decided)
     SELECT booking_id, $1::date, veg, nonveg, 0, 0, 0, 0, ARRAY[$2::text]
     FROM unnest($3::varchar[], $4::int[], $5::int[]) AS new (booking_id, veg, nonveg)
     ON CONFLICT (booking_id, date) DO UPDATE SET
       ${meal}_veg = EXCLUDED.${meal}_veg, ${meal}_nonveg = EXCLUDED.${meal}_nonveg,
       decided = array_remove(meals.decided, $2::text) || $2::text`,
    [day, meal, plates.map((one) => one.booking_id), plates.map((one) => one.veg), plates.map((one) => one.nonveg)]
  );
}

export const saveExtras = (day: string, meal: Meal, { veg, nonveg }: Plates, db: Db) =>
  db.query(
    `INSERT INTO meal_extras (day, meal, veg, nonveg) VALUES ($1, $2, $3, $4)
     ON CONFLICT (day, meal) DO UPDATE SET veg = EXCLUDED.veg, nonveg = EXCLUDED.nonveg`,
    [day, meal, veg, nonveg]
  );

type Tap = { came: boolean; at: Date; by: string; phone?: string };

// Of two ticks the earlier one stays. Otherwise the last tap counts, also when an older one arrives
// later because that phone had no internet.
export async function saveMark(day: string, meal: Meal, booking_id: string, { came, at, by, phone }: Tap, db: Db) {
  await db.query(
    `INSERT INTO meal_marks AS old (day, meal, booking_id, came_at, changed_at, marked_by, phone)
     VALUES ($1, $2, $3, CASE WHEN $4 THEN $5::timestamptz END, $5, $6, $7)
     ON CONFLICT (day, meal, booking_id) DO UPDATE SET
       came_at = EXCLUDED.came_at, changed_at = greatest(old.changed_at, EXCLUDED.changed_at), marked_by = EXCLUDED.marked_by,
       phone = CASE WHEN old.came_at IS NULL THEN EXCLUDED.phone ELSE coalesce(old.phone, EXCLUDED.phone) END
     WHERE CASE WHEN old.came_at IS NOT NULL AND $4 THEN EXCLUDED.came_at < old.came_at ELSE EXCLUDED.changed_at >= old.changed_at END`,
    [day, meal, booking_id, came, at, by, phone ?? null]
  );
}

// Whoever comes eats what stands there, so a suggested number is confirmed by it.
export async function tick(list: DayList, meal: Meal, booking_id: string, tap: Tap, db: Db) {
  const cell = booking_id === EXTRA ? list.extras[meal] : list.guests.find((guest) => guest.booking_id === booking_id)?.meals[meal];
  if (!cell || (tap.came && countOf(cell) === 0)) return;
  if (tap.came && "state" in cell && cell.state === "suggested") await savePlates(list.day, meal, [{ booking_id, ...cell }], db);
  await saveMark(list.day, meal, booking_id, tap, db);
}
