// When each meal is served. The times are the buffets of the Ordering page, so staff change them in
// one place. They count while ordering is switched off too: guests still eat.
import { DAY, dayOf, MINUTE, served, span, startOfDay } from "../ordering/hours";
import type { Buffet } from "../ordering/settings";

export const MEALS = ["breakfast", "lunch", "dinner"] as const;
export type Meal = (typeof MEALS)[number];
export type Span = { from: number; to: number };
export type Serving = Span & { day: string; meal: Meal };

// Staff name the buffets as they like. One that is called "Supper" goes by the hour it starts.
const isNamed = (buffet: Buffet, meal: Meal) => buffet.name.toLowerCase().includes(meal);
const byHour = (from: string): Meal | null => (from < "11:00" ? "breakfast" : from < "16:00" ? "lunch" : from >= "18:00" ? "dinner" : null);

function buffetsOf(buffets: Buffet[], meal: Meal): Buffet[] {
  const named = buffets.filter((buffet) => isNamed(buffet, meal));
  if (named.length > 0) return named;
  return buffets.filter((buffet) => byHour(buffet.from) === meal && !MEALS.some((other) => isNamed(buffet, other)));
}

// Null for a meal that is not served on that day.
export function timesOn(buffets: Buffet[], day: string): Record<Meal, Span | null> {
  const start = startOfDay(Date.parse(day));
  const times = (meal: Meal) => {
    const spans = buffetsOf(buffets, meal).filter((buffet) => served(buffet.days, start)).map((buffet) => span(buffet, start));
    return spans.length > 0 ? { from: Math.min(...spans.map(([from]) => from)), to: Math.max(...spans.map(([, to]) => to)) } : null;
  };
  return { breakfast: times("breakfast"), lunch: times("lunch"), dinner: times("dinner") };
}

function servings(buffets: Buffet[], from: number, days: number): Serving[] {
  return Array.from({ length: days }, (_, index) => dayOf(from + index * DAY)).flatMap((day) => {
    const times = timesOn(buffets, day);
    return MEALS.flatMap((meal) => (times[meal] ? [{ day, meal, ...times[meal]! }] : []));
  });
}

// Guests come a little early and leave a little late.
export const OPENS_BEFORE = 30 * MINUTE;
const CLOSES_AFTER = 30 * MINUTE;

// The meal guests can come to at this moment. Yesterday's counts too, for a dinner past midnight.
export function servingAt(buffets: Buffet[], at: number): Serving | null {
  const near = servings(buffets, at - DAY, 2);
  return (
    near.find((one) => at >= one.from && at < one.to) ??
    near.find((one) => at >= one.from - OPENS_BEFORE && at < one.to + CLOSES_AFTER) ??
    null
  );
}

// Only while the food is on the table.
export const mealOn = (buffets: Buffet[], at = Date.now()): Meal | null => {
  const serving = servingAt(buffets, at);
  return serving && at >= serving.from && at < serving.to ? serving.meal : null;
};

export const nextServing = (buffets: Buffet[], at: number): Serving | null =>
  servings(buffets, at, 8).filter((one) => one.from > at).sort((a, b) => a.from - b.from)[0] ?? null;
