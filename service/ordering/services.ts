// What guests can ask the front desk for: fresh towels, a cleaning, a car.
//
// A service is an item on Manage Items, like a dish. Its column `service` says what the guest is asked.
// How a request is placed and answered is in requests.ts.
import { BadInput } from "./errors";
import type { Stay } from "./guest";
import { clock, isDuring, MINUTE, span, startOfDay } from "./hours";
import type { Dish } from "./menu";
import { Hours, isTime } from "./settings";

export const ICONS = ["bell", "car", "metro", "train", "bus", "towel", "cleaning", "soap", "bed", "repair", "alarm", "laundry", "haircut", "print", "tour"];

export type Service = {
  group: string; // the heading it stands under
  place: number | null; // the order on the page, the lowest first
  icon: string;
  many: boolean; // the guest says how many
  ask: string; // the question above the choices, such as "Which terminal?"
  choices: string[];
  time: boolean; // the guest says when
  now: boolean; // beside a time the guest can also choose "Now"
  hours: Hours | null; // null is day and night
};

export const NEW_SERVICE: Service = { group: "More", place: null, icon: "bell", many: false, ask: "", choices: [], time: false, now: false, hours: null };

// Always the same order of the fields, so that two of them can be compared as text.
export function checkService(value: any): Service {
  const words = (text: unknown, what: string, max: number) => {
    if (typeof text !== "string") throw new BadInput(`${what} is missing.`);
    if (text.trim().length > max) throw new BadInput(`${what} is too long.`);
    return text.trim();
  };
  const yes = (flag: unknown) => {
    if (typeof flag !== "boolean") throw new BadInput("A choice of the service is missing.");
    return flag;
  };
  if (!value || !Array.isArray(value.choices)) throw new BadInput("The settings of the service are missing.");
  const group = words(value.group, "The group", 40);
  if (!group) throw new BadInput("The group is missing.");
  const choices = [...new Set<string>(value.choices.map((choice: unknown) => words(choice, "A choice", 40)).filter(Boolean))];
  if (choices.length > 12) throw new BadInput("A guest can choose between 12 things at most.");
  const { hours } = value;
  if (hours !== null && (!isTime(hours?.from) || !isTime(hours?.to))) throw new BadInput("Please fill in both times.");
  if (hours && hours.from === hours.to) throw new BadInput("The two times are the same.");
  const time = yes(value.time);
  return {
    group,
    place: Number.isInteger(value.place) ? value.place : null,
    icon: ICONS.includes(value.icon) ? value.icon : "bell",
    many: yes(value.many),
    ask: words(value.ask, "The question", 60),
    choices,
    time,
    now: time && yes(value.now),
    hours: hours && { from: hours.from, to: hours.to },
  };
}

const LAST = Number.MAX_SAFE_INTEGER;
const inOrder = (a: Dish, b: Dish) => (a.service!.place ?? LAST) - (b.service!.place ?? LAST) || a.name.localeCompare(b.name);

// Some guests take their car a while after they gave the room back.
const AFTER_THE_STAY = 12 * 60 * MINUTE;
export const untilWhen = (stay: Stay) => new Date(stay.checkout).getTime() + AFTER_THE_STAY;
export const opens = (hours: Hours, at: number) => clock(span(hours, startOfDay(at))[0]);

// For the Services page, group by group. `now` is here because the clock of a phone can be wrong.
export function servicesForMenu(dishes: Dish[], stay: Stay | null, now = Date.now()) {
  const offered = dishes.filter((dish) => dish.service && dish.available).sort(inOrder);
  const groups = [...new Set(offered.map((dish) => dish.service!.group))];
  return {
    now,
    until: stay && untilWhen(stay),
    groups: groups.map((name) => ({
      name,
      services: offered
        .filter((dish) => dish.service!.group === name)
        .map((dish) => {
          const { icon, many, ask, choices, time, now: orNow, hours } = dish.service!;
          return {
            id: dish.item_id,
            name: dish.name,
            text: dish.description?.trim() ?? "",
            price: dish.final, // with GST
            menuPrice: dish.price,
            icon,
            many,
            ask: choices.length ? ask || "Which one?" : "",
            choices,
            time,
            now: orNow,
            hours,
            // Closed now. Where the guest picks a time, it can still be asked for.
            from: hours && !time && !isDuring(hours, now) ? opens(hours, now) : null,
          };
        }),
    })),
  };
}
