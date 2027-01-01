// The look of the guest app and the staff app through the year. Staff pick one on the Ordering page,
// or leave it to the month. `snow` in the settings is the switch for all of it: it was there first.
const SEASONS = ["snow", "summer", "monsoon", "autumn"] as const;
export const WEATHERS = ["month", ...SEASONS] as const;
export type Weather = (typeof WEATHERS)[number];
type Season = (typeof SEASONS)[number];

// January to December, in Delhi.
const MONTHS: Season[] = [
  "snow", "snow", "summer", "summer", "summer", "summer",
  "monsoon", "monsoon", "monsoon", "autumn", "autumn", "snow",
];
const INDIA = 5.5 * 60 * 60 * 1000;
export const seasonAt = (time: number): Season => MONTHS[new Date(time + INDIA).getUTCMonth()];

// What the apps show now. Pages that are still open from before know only `snow`.
export function weatherNow({ snow, weather }: { snow: boolean; weather: Weather }, time = Date.now()) {
  const season = !snow ? null : weather === "month" ? seasonAt(time) : weather;
  return { snow: season === "snow", weather: season };
}
