// A made-up guest: for the preview on the page Messages, and for the examples that WhatsApp wants to see
// before it approves a text.
import { DAY, MINUTE, startOfDay } from "../ordering/hours";
import type { Arrival } from "./arrivals";
import { about, FILL_INS, Moment, Text } from "./originals";
import { fits } from "./who";
import { House, write, Written } from "./write";

const HOUR = 60 * MINUTE;

// What can be different from guest to guest and changes what is in a text.
export const CASES = {
  no_trip: "No hotel car",
  no_driver: "No driver yet",
  no_car: "No car chosen",
  checked_in: "Checked in already",
  email_known: "Email ID is known",
  no_company: "No company",
};
export type Case = keyof typeof CASES;
const ALL = Object.keys(CASES) as Case[];

const AFTERNOON = 14.5 * HOUR; // it is half past two, an hour before the pick-up

export function madeUpGuest(at: Moment, cases: Case[] = [], today = startOfDay(Date.now())): Arrival {
  const { car, here, email } = about(at);
  const is = (one: Case) => cases.includes(one);
  const arrives = new Date(today + 16.5 * HOUR);
  const chosen = !is("no_car");
  return {
    booking_id: "example",
    name: "Ravi Kumar",
    company: is("no_company") ? "" : "Seabird Crewing",
    room: "104",
    email: email || at === "email_sent" || is("email_known") ? "ravi.kumar@example.com" : "",
    phone: "98000 00001",
    booked_at: null,
    due: arrives,
    arrives,
    checkin: arrives,
    checkout: new Date(today + 4 * DAY + 10 * HOUR),
    changed_rooms: false,
    front: here || (is("checked_in") && at !== "new_photo") ? "front" : null,
    back: null,
    photo_refused_at: null,
    arrived_at: here ? arrives : null,
    arrival_noted: true,
    trip:
      is("no_trip") && !car
        ? null
        : { id: null, at: new Date(today + 15.5 * HOUR), place: "airport t3", driver: is("no_driver") ? null : "Suresh", driver_phone: "98000 00002", car: chosen ? "Innova" : null, number: chosen ? "DL 1AB 1234" : null },
    ordered: null,
    sent: {},
  };
}

// These three can be told from a made-up guest. All other conditions don't change what is in a text.
const TOLD = ["car", "driver", "checkin"];
const canBe = ({ at, who, text }: Text, guest: Arrival) =>
  fits(who.filter(({ what }) => TOLD.includes(what)), guest, 60) && !(about(at).car && text.includes("{driver}") && !guest.trip?.driver); // such a one waits for the driver

// What each fill-in says about the made-up guest.
export const examples = (house: House) =>
  write({ text: Object.keys(FILL_INS).map((word) => `{${word}}`).join("\n"), button: null }, madeUpGuest("after_arrival", ["email_known"]), house, startOfDay(Date.now()) + AFTERNOON).values;

const reads = ({ text, button }: Written) => JSON.stringify([text, button]);

// The text as one guest gets it, and what to try: the cases in which it reads another way.
export function preview(message: Text, house: House, cases: Case[]) {
  const written = (chosen: Case[]) => {
    const guest = madeUpGuest(message.at, chosen);
    return canBe(message, guest) ? write(message, guest, house, startOfDay(Date.now()) + AFTERNOON) : null;
  };
  // Where only guests without a driver get it, the made-up one has none.
  const base = [[], ["no_driver"], ["no_trip"], ["checked_in"], ["no_driver", "checked_in"], ["no_trip", "checked_in"]] as Case[][];
  const least = base.find((chosen) => written(chosen)) ?? [];
  const now = written([...least, ...cases]) ?? written(least);
  const others = ALL.filter((one) => {
    const [without, other] = [written([...least, ...cases.filter((some) => some !== one)]), written([...least, ...cases, one])];
    return without && other && reads(without) !== reads(other);
  });
  return { text: now?.text ?? "", button: now?.button?.words ?? null, cases: others.map((one) => ({ one, words: CASES[one], on: cases.includes(one) })) };
}

// Every way a text can read. WhatsApp approves each of them on its own.
export function readings(message: Text, house: House): Written[] {
  const today = startOfDay(Date.now());
  const found = new Map<string, Written>();
  for (let mask = 0; mask < 2 ** ALL.length; mask++) {
    const guest = madeUpGuest(message.at, ALL.filter((_, index) => mask & (2 ** index)), today);
    if (!canBe(message, guest)) continue;
    const written = write(message, guest, house, today + AFTERNOON);
    const key = JSON.stringify([written.pattern, written.button]);
    if (!found.has(key)) found.set(key, written);
  }
  return [...found.values()];
}
