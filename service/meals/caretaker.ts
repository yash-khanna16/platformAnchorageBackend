// The caretaker's list at the buffet: who eats today, and a tick for guests without a phone.
import { withTransaction } from "../../db";
import { tellStaffMealsChanged } from "../../socket";
import { personKey, shortNames } from "../ordering/guest";
import { clock, DAY, dayOf } from "../ordering/hours";
import { getOrderingSettings } from "../ordering/settings";
import { cameAt, countOf, DayList, EXTRA, Guest, readDay, shortDay, takeTurns, tick } from "./list";
import { Meal, MEALS, OPENS_BEFORE, servingAt } from "./times";

// Two guests in a room can have the same short name, then both are written out.
function shortNameOf(guest: Guest, list: DayList): string {
  const room = list.guests.filter((one) => one.room === guest.room);
  return shortNames(room)[room.indexOf(guest)];
}

function readMeal(list: DayList, meal: Meal, at: number) {
  const span = list.times[meal];
  // Before the desk has told the kitchen, the list can still change. A meal that is not served
  // today has nothing to tell, but somebody can still have a plate.
  const ready = !span || at >= span.from || !!list.told[meal];
  const eaters = list.guests.filter((guest) => countOf(guest.meals[meal]) > 0);
  const extras = list.extras[meal];
  const people = [
    ...eaters.map((guest) => ({ id: personKey(guest), room: guest.room, name: shortNameOf(guest, list), cell: guest.meals[meal] })),
    ...(countOf(extras) > 0 ? [{ id: EXTRA, room: "", name: "Extra plates", cell: extras }] : []),
  ].map(({ id, room, name, cell }) => ({ id, room, name, veg: cell.veg, nonveg: cell.nonveg, came: cameAt(cell.came, span) }));
  return {
    meal,
    served: !!span,
    ready,
    starts: span && at < span.from ? clock(span.from) : null,
    open: !!span && at >= span.from - OPENS_BEFORE,
    people: ready ? people : [],
  };
}

export async function readToday(at = Date.now()) {
  const { buffets } = await getOrderingSettings();
  // A dinner past midnight still belongs to the day before.
  const now = servingAt(buffets, at);
  const day = now?.day ?? dayOf(at);
  const list = await readDay(day, at);
  const weekday = new Date(day).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
  return { at, day, date: `${weekday} ${shortDay(day)}`, now: now?.meal ?? null, meals: MEALS.map((meal) => readMeal(list, meal, at)) };
}

// `at`: the time of the tap by this server's clock, which the list brings along. The caretaker's
// phone keeps ticks while it has no internet, and a slow line must not change their order.
export type LateTick = { meal: Meal; id: string; came: boolean; at: number };

export async function saveTicks(day: string, ticks: LateTick[], by: string) {
  const now = Date.now();
  if (day <= dayOf(now) && day >= dayOf(now - DAY)) {
    await withTransaction(async (db) => {
      await takeTurns(day, db);
      const list = await readDay(day, now, db);
      for (const { meal, id, came, at } of ticks) {
        const booking_id = id === EXTRA ? EXTRA : list.guests.find((guest) => personKey(guest) === id)?.booking_id;
        const opened = (list.times[meal]?.from ?? 0) - OPENS_BEFORE;
        const tapped = new Date(Math.min(now, Math.max(at, opened)));
        if (booking_id) await tick(list, meal, booking_id, { came, at: tapped, by }, db);
      }
    });
    tellStaffMealsChanged();
  }
  return readToday();
}
