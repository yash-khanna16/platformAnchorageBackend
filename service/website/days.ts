// Days of a stay, written as "2027-01-07". Always days in India, wherever the guest is.
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const INDIA = 330 * MINUTE; // India has no summer time, so this never changes

// "12:00". Until the night ends it still belongs to the day before.
export type Times = { checkIn: string; checkOut: string; nightEnds: string };
const after = (time: string) => (Number(time.slice(0, 2)) * 60 + Number(time.slice(3))) * MINUTE;

export const startOf = (day: string): number => Date.parse(`${day}T00:00:00+05:30`);
export const dayOf = (time: number): string => new Date(time + INDIA).toISOString().slice(0, 10);
export const minuteOf = (time: number): string => new Date(time + INDIA).toISOString().slice(0, 16); // "2027-01-07T19:52"
export const addDays = (day: string, count: number): string => dayOf(startOf(day) + count * DAY);
export const nightsBetween = (from: string, to: string): number => Math.round((startOf(to) - startOf(from)) / DAY);
export const nightsOf = (from: string, to: string): string[] => Array.from({ length: Math.max(0, nightsBetween(from, to)) }, (_, i) => addDays(from, i));

export const isDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(startOf(value)) && dayOf(startOf(value)) === value;

// The night that can still be slept in. Somebody who needs a room at 2 am books the evening before.
export const tonight = (now: number, { nightEnds }: Times): string => dayOf(now - after(nightEnds));

export const wholeMinute = (time: number): number => Math.floor(time / MINUTE) * MINUTE;

// When a stay takes up its room. One that has begun already starts now.
export const hoursOf = (from: string, to: string, now: number, { checkIn, checkOut }: Times) => ({
  checkin: new Date(Math.max(startOf(from) + after(checkIn), wholeMinute(now))),
  checkout: new Date(startOf(to) + after(checkOut)),
});

// The desk changed a time. Coming earlier or leaving later on the same day, or during the night after
// it, is still the same day of the stay, so it never adds a night to what the guest pays.
export function dayAfterChange(day: string, time: number, { nightEnds }: Times, otherwise: (time: number) => string): string {
  return time >= startOf(day) && time < startOf(day) + DAY + after(nightEnds) ? day : otherwise(time);
}

// ---- As people say it

const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const date = (day: string) => new Date(`${day}T00:00:00Z`);

// "7 January"
export const shortDay = (day: string): string => `${date(day).getUTCDate()} ${MONTHS[date(day).getUTCMonth()]}`;
// "Thu 7 January"
export const longDay = (day: string): string => `${WEEK[date(day).getUTCDay()]} ${shortDay(day)}`;
// "7 to 10 January", "30 January to 2 February"
export function range(from: string, to: string): string {
  if (from === to) return shortDay(from);
  return `${from.slice(0, 7) === to.slice(0, 7) ? date(from).getUTCDate() : shortDay(from)} to ${shortDay(to)}`;
}
// "12 noon", "11 am", "2:30 pm"
export function clock(time: string): string {
  const hour = Number(time.slice(0, 2));
  const minutes = time.slice(3) === "00" ? "" : `:${time.slice(3)}`;
  return time === "12:00" ? "12 noon" : `${hour % 12 || 12}${minutes} ${hour < 12 ? "am" : "pm"}`;
}

// When guests can say they arrive: three hours at a time from check-in to midnight, and after it.
export function arrivals({ checkIn }: Times): { id: string; text: string }[] {
  const hour = (at: number) => (at >= 24 ? "midnight" : clock(`${String(at).padStart(2, "0")}:00`));
  const parts: { id: string; text: string }[] = [];
  for (let at = Number(checkIn.slice(0, 2)); at < 24; at += 3) {
    const [from, to] = [hour(at), hour(at + 3)];
    parts.push({ id: String(at), text: `${from.slice(-2) === to.slice(-2) ? from.slice(0, -3) : from} to ${to}` });
  }
  return [...parts, { id: "24", text: "After midnight" }];
}
// When it begins, from what was saved: such a text, after midnight with the date behind it. null if nobody said.
export function arrivalFrom(day: string, saved: string | null, times: Times): number | null {
  const part = arrivals(times).find(({ text }) => saved?.toLowerCase().startsWith(text.toLowerCase()));
  return part ? startOf(day) + Number(part.id) * 60 * MINUTE : null;
}

// "1 night", "2 nights", "2 extra mattresses"
export const count = (number: number, word: string): string => `${number} ${word}${number === 1 ? "" : word.endsWith("s") ? "es" : "s"}`;
