// A message the way one guest reads it: with everything filled in, and without the lines that are not
// for this guest or that nobody knows the answer to.
import { fullName } from "../ordering/guest";
import { clock, DAY, dayOf, MINUTE, startOfDay } from "../ordering/hours";
import { isRealEmail } from "../ordering/mail";
import type { Arrival } from "./arrivals";
import { linkTo } from "./link";
import { Button, FillIn, Line, OPENS, Text } from "./originals";
import type { MessageSettings } from "./settings";
import { Said, saidAbout } from "./trips";

const HOUR = 60 * MINUTE;

export type House = Pick<MessageSettings, "name" | "number" | "address">;
export type Written = {
  text: string;
  button: { words: string; link: string } | null;
  by_hand: string; // for the front desk's own WhatsApp, where a message can't have a button
  pattern: string; // with {name} and the like still in it, the way WhatsApp approves it
  values: Record<string, string>; // what stands there for this guest
};

const longDay = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" });

function timeOfDay(at: number): string {
  const hour = Math.floor((at - startOfDay(at)) / HOUR);
  return hour >= 4 && hour < 12 ? "morning" : hour >= 12 && hour < 17 ? "afternoon" : "evening";
}

// Who comes before 8 am has the room from the night before. The company chart counts the same way.
export const nightsOf = ({ arrives, checkout }: Pick<Arrival, "arrives" | "checkout">) =>
  Math.max(1, Math.round((startOfDay(checkout.getTime()) - startOfDay(arrives.getTime() - 8 * HOUR)) / DAY));

// What the fill-ins say about a guest. Empty: not known.
function knownAbout(guest: Arrival, house: House, now: number): Record<FillIn, string> {
  const [arrives, checkout] = [guest.due.getTime(), guest.checkout.getTime()]; // as booked, also when the guest comes later
  const trip = guest.trip && saidAbout(guest.trip);
  const pickUp = guest.trip?.at.getTime() ?? 0;
  return {
    name: fullName(guest) || "Guest",
    "time of day": timeOfDay(now),
    "arrival day": longDay(arrives),
    "arrival time": clock(arrives, true),
    "check-out day": longDay(checkout),
    "check-out time": clock(checkout, true),
    nights: String(nightsOf(guest)),
    company: guest.company,
    driver: trip?.driver ?? "",
    car: trip?.car ?? "",
    "pick-up": trip ? `${trip.place}, ${dayOf(pickUp) === dayOf(now) ? "today" : longDay(pickUp)} at ${clock(pickUp, true)}` : "",
    room: guest.arrived_at ? guest.room : "",
    house: house.name,
    number: house.number,
    address: house.address,
    "email ID": isRealEmail(guest.email) ? guest.email : "",
  };
}

const isFor: Record<Line, (guest: Arrival) => boolean> = {
  "only without email ID": ({ email }) => !isRealEmail(email),
  "only before check-in": ({ front }) => !front,
  "only with a hotel car": ({ trip }) => Boolean(trip),
  "only without a hotel car": ({ trip }) => !trip,
};

const ONLY = /^\s*\{(only [^{}]*)\}\s*/;
const FILL_IN = /\{([^{}]*)\}/g;
export const fillInsOf = (text: string) => [...text.matchAll(FILL_IN)].map(([, word]) => word);
const OURS = ["house", "number", "address"]; // the same for everybody, so WhatsApp gets them as words

function linkOf({ opens, link }: Button, guest: Arrival, { name, address }: House): string {
  if (opens === "page") return link;
  if (opens === "map") return mapOf({ name, address });
  const { to } = OPENS[opens];
  return linkTo(guest.booking_id) + (to && `?to=${to}`);
}
export const mapOf = ({ name, address }: Pick<House, "name" | "address">) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([name, address].filter(Boolean).join(", "))}`;

// The link takes the place of the button: above the regards, or else at the end.
function withLink(text: string, { words, link }: { words: string; link: string }): string {
  const paragraphs = text.replace(/\bbutton\b/g, "link").split("\n\n");
  const regards = /^(regards|best|warm|kind|thank|team)\b/i.test(paragraphs[paragraphs.length - 1]);
  paragraphs.splice(regards ? -1 : paragraphs.length, 0, `${words}:\n${link}`);
  return paragraphs.join("\n\n");
}

export function write({ text, button }: Pick<Text, "text" | "button">, guest: Arrival, house: House, now = Date.now()): Written {
  const known: Record<string, string> = knownAbout(guest, house, now);
  const pattern = text
    .split("\n")
    .filter((line) => {
      const only = ONLY.exec(line)?.[1] as Line | undefined;
      return (!only || isFor[only](guest)) && fillInsOf(line.replace(ONLY, "")).every((word) => known[word]);
    })
    .map((line) => line.replace(ONLY, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .replace(FILL_IN, (whole, word) => (OURS.includes(word) ? known[word] : whole));

  const values: Record<string, string> = {};
  const filled = pattern.replace(FILL_IN, (_, word) => (values[word] = known[word].replace(/\s+/g, " ").trim()));
  // Whoever has checked in is not asked to.
  const below = button && !(button.opens === "checkin" && guest.front) ? { words: button.words, link: linkOf(button, guest, house) } : null;
  return { text: filled, button: below, by_hand: below ? withLink(filled, below) : filled, pattern, values };
}

// What a text says about the car, also in a line that is left out because nobody has chosen one yet.
const PARTS: Partial<Record<string, (keyof Said)[]>> = { driver: ["driver"], car: ["car"], "pick-up": ["place", "at"] };
export function carIn(text: string, guest: Arrival): Partial<Said> | null {
  if (!guest.trip) return null;
  const said = saidAbout(guest.trip);
  const parts = fillInsOf(text).flatMap((word) => PARTS[word] ?? []);
  return parts.length > 0 ? Object.fromEntries(parts.map((part) => [part, said[part]])) : null;
}
