// When food can be ordered.
//
//   stopped  staff switched ordering off
//   buffet   a buffet is being served and nothing else is sold (staff can allow it, then the
//            kitchen's hours count as at any other time)
//   open     the full kitchen works
//   night    only the dishes marked "day and night"
//
// Services (towels, printing, cars) ignore all of this, they have their own hours.
import { Hours, OrderingSettings } from "./settings";

export const MINUTE = 60 * 1000;
export const DAY = 24 * 60 * MINUTE;
const INDIA = 330 * MINUTE; // India has no summer time, so this never changes

export type PhaseName = "stopped" | "buffet" | "open" | "night";
type Phase = { name: PhaseName; buffet?: string };

export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
// Midnight in India of the day that holds `at`.
export const startOfDay = (at: number) => Math.floor((at + INDIA) / DAY) * DAY - INDIA;
// "2026-12-29", the day in India.
export const dayOf = (at: number) => new Date(at + INDIA).toISOString().slice(0, 10);
const weekday = (dayStart: number) => new Date(dayStart + INDIA).getUTCDay(); // 0 is Sunday

// The start and end on one day. An end before the start is on the next day.
export function span(hours: Hours, dayStart: number): [number, number] {
  const from = minutesOf(hours.from);
  const to = minutesOf(hours.to);
  return [dayStart + from * MINUTE, dayStart + (to > from ? to : to + 24 * 60) * MINUTE];
}

export function served(days: string, dayStart: number): boolean {
  const weekend = [0, 6].includes(weekday(dayStart));
  return days === "every day" || (days === "weekends" && weekend) || (days === "weekdays" && !weekend);
}

// Today, and yesterday for hours that go past midnight.
const daysAround = (at: number) => [startOfDay(at), startOfDay(at) - DAY];

function during(hours: Hours, day: number, at: number): boolean {
  const [from, to] = span(hours, day);
  return at >= from && at < to;
}

export const isDuring = (hours: Hours, at: number) => daysAround(at).some((day) => during(hours, day, at));

function buffetAt(settings: OrderingSettings, at: number): string | null {
  for (const day of daysAround(at)) {
    const buffet = settings.buffets.find((b) => served(b.days, day) && during(b, day, at));
    if (buffet) return buffet.name;
  }
  return null;
}

function phaseAt(settings: OrderingSettings, at: number): Phase {
  if (!settings.open) return { name: "stopped" };
  const buffet = settings.during_buffets ? null : buffetAt(settings, at);
  if (buffet) return { name: "buffet", buffet };
  return { name: isDuring(settings.kitchen, at) ? "open" : "night" };
}

const same = (a: Phase, b: Phase) => a.name === b.name && a.buffet === b.buffet;
const orderable = (phase: Phase, dayAndNight: boolean) => phase.name === "open" || (phase.name === "night" && dayAndNight);

// "7 pm", or "7:00 pm" where the minutes always belong.
export function clock(at: number, withMinutes = false): string {
  const time = new Date(at + INDIA);
  const hour = time.getUTCHours();
  const minute = time.getUTCMinutes();
  return `${hour % 12 || 12}${minute || withMinutes ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "am" : "pm"}`;
}

export type Now = {
  phase: PhaseName;
  line: string; // the line under the greeting
  buffet: string | null; // the one being served now, also when food can be ordered beside it
  until: string | null; // when this phase ends
  canOrder: (dayAndNight: boolean) => boolean;
  // When a dish can be ordered next, in ms. Null when that is not known.
  nextTime: (dayAndNight: boolean) => number | null;
};

export function readClock(settings: OrderingSettings, at = Date.now()): Now {
  const phase = phaseAt(settings, at);

  // Every moment in the next week at which something starts or ends.
  const moments: number[] = [];
  if (settings.open) {
    for (let day = startOfDay(at) - DAY; day < at + 8 * DAY; day += DAY) {
      [settings.kitchen, ...settings.buffets].forEach((hours) => moments.push(...span(hours, day)));
    }
  }
  const ahead = moments.filter((moment) => moment > at).sort((a, b) => a - b);
  const change = ahead.find((moment) => !same(phaseAt(settings, moment), phase));
  const next = change === undefined ? null : phaseAt(settings, change);
  const until = change === undefined ? null : clock(change);

  let line = "Ordering is closed";
  if (phase.name === "buffet") line = `${phase.buffet} buffet${until ? ` until ${until}` : ""}`;
  if (phase.name === "open") line = !until ? "Open all day" : next?.name === "buffet" ? `Order until ${until}` : `Full menu until ${until}`;
  if (phase.name === "night") line = !until ? "Night menu" : next?.name === "open" ? `Open · more from ${until}` : `Night menu until ${until}`;

  return {
    phase: phase.name,
    line,
    buffet: settings.open ? buffetAt(settings, at) : null,
    until,
    canOrder: (dayAndNight) => orderable(phase, dayAndNight),
    nextTime: (dayAndNight) => ahead.find((moment) => orderable(phaseAt(settings, moment), dayAndNight)) ?? null,
  };
}
