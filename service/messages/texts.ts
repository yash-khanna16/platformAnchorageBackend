// Every message to a guest, word for word. {name} and the like are filled in.
//
// The welcome is the front desk's own text. A message that starts a chat has to be approved by Meta
// before the software may send it, so whoever changes a text here sends it in once more.
import { fullName } from "../ordering/guest";
import { clock, dayOf } from "../ordering/hours";
import { APP, isRealEmail } from "../ordering/mail";
import type { Arrival, Trip } from "./arrivals";
import { linkTo } from "./link";
import { spaced, whatsAppNumber } from "./phone";
import type { House } from "./settings";

const ASK_FOR_EMAIL = "*Kindly share your email ID for booking confirmation.*";
const CAR = "*Driver:* {driver}\n*Car:* {car}\n*Pick-up:* {pickup}";

// `button` stands under the message and opens the guest's personal link.
// `subject` is for the email that goes out instead when a number is not on WhatsApp.
type Text = { subject: string; greeting?: string; lines: string[]; button?: string };
const TEXTS = {
  // When the booking is made.
  welcome: {
    subject: "Your stay at Anchorage",
    lines: [
      "Greetings from {house}.",
      "We will be coordinating your accommodation and transportation during your stay in Delhi from {from} to {to}.",
      "For any assistance, please contact us on {number} (24/7).",
      ASK_FOR_EMAIL,
      "Driver details for your airport pick-up will be shared closer to your arrival.",
    ],
  },
  // An hour before the pick-up.
  driver: {
    subject: "Your pick-up",
    lines: ["Here are the details of your pick-up.", CAR, "You can check in on the way and save time at the front desk."],
    button: "Check in",
  },
  // When the driver, the car or the time is another one after that.
  change: { subject: "A change to your pick-up", lines: ["There is a change to your pick-up. These are the new details.", CAR], button: "Check in" },
  // Two hours before the arrival, for guests who come without our car.
  nocar: {
    subject: "Check in from your phone",
    lines: ["We look forward to welcoming you to Anchorage today.", "You can check in from your phone now and save time at the front desk."],
    button: "Check in",
  },
  // When the ID can't be read.
  again: { subject: "One photo is hard to read", lines: ["One photo from your check-in is hard to read. Kindly take it once more."], button: "Take it again" },
  // When the guest stands at the front desk. The room is told here for the first time, before that it can change.
  room: {
    subject: "Your room at Anchorage",
    greeting: "Welcome to Anchorage, {name}",
    lines: [
      "Your room is *{room}*.",
      "If you need anything during your stay, such as food, towels or a car, kindly use the button below. Your request goes straight to our team.",
    ],
    button: "Open my stay",
  },
} satisfies Record<string, Text>;

export type Kind = keyof typeof TEXTS;
export const isKind = (kind: unknown): kind is Kind => typeof kind === "string" && Object.keys(TEXTS).includes(kind);

const longDay = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" });

function timeOfDay(at: number): string {
  const [hour, half] = [parseInt(clock(at)) % 12, clock(at).slice(-2)];
  if (half === "am") return hour >= 4 ? "morning" : "evening";
  return hour < 5 ? "afternoon" : "evening";
}

// Staff type places in small letters: "airport t3".
const placeName = (typed: string) => typed.replace(/(^|\s)[a-z]/g, (start) => start.toUpperCase());

function pickUp({ place, at }: Trip, now: number): string {
  const time = new Date(at).getTime();
  return `${placeName(place)}, ${dayOf(time) === dayOf(now) ? "today" : longDay(time)} at ${clock(time, true)}`;
}

const joined = (...parts: (string | null)[]) => parts.filter(Boolean).join(", ");

function facts(guest: Arrival, number: string, now: number): Record<string, string> {
  const { trip } = guest;
  const driverNumber = whatsAppNumber(trip?.driver_phone);
  return {
    time: timeOfDay(now),
    name: fullName(guest) || "Guest",
    from: longDay(guest.arrives.getTime()),
    to: longDay(guest.checkout.getTime()),
    number,
    room: guest.room,
    driver: trip?.driver ? joined(fullName({ name: trip.driver }), driverNumber ? spaced(driverNumber) : trip.driver_phone) : "",
    car: trip ? joined(trip.car, trip.number) : "",
    pickup: trip ? pickUp(trip, now) : "",
  };
}

// With {name} and the like still in it. The house is always the same, so Meta gets it as words.
function pattern(kind: Kind, emailIsKnown: boolean, house: string): string {
  const text: Text = TEXTS[kind];
  const lines = text.lines.filter((line) => !(emailIsKnown && line === ASK_FOR_EMAIL));
  return [text.greeting ?? "Good {time}, {name}", ...lines, "Regards,\nTeam Anchorage"].join("\n\n").replace("{house}", house);
}

export type Message = {
  kind: Kind;
  subject: string;
  text: string;
  button: { words: string; link: string } | null;
  by_hand: string; // for the front desk's own WhatsApp, where a message can't have a button
  template: string; // how it is called at Meta
  values: Record<string, string>; // what is filled in there
};

// The link in place of the button: right after the last sentence, or else on lines of its own.
function withLink(text: string, words: string, link: string): string {
  const [body, regards] = text.replace("the button below", "this link").split(/(?=\n\nRegards,)/);
  return `${body.endsWith(".") ? body.slice(0, -1) : `${body}\n\n${words}`}:\n${link}${regards}`;
}

export function writeMessage(kind: Kind, guest: Arrival, { name: house, number }: House, now = Date.now()): Message {
  const emailIsKnown = isRealEmail(guest.email);
  const known = facts(guest, number, now);
  const values: Record<string, string> = {};
  const text = pattern(kind, emailIsKnown, house).replace(/\{(\w+)\}/g, (_, fact) => (values[fact] = known[fact].replace(/\s+/g, " ").trim()));
  const { subject, button }: Text = TEXTS[kind];
  const link = linkTo(guest.booking_id);
  return {
    kind,
    subject,
    text,
    button: button ? { words: button, link } : null,
    by_hand: button ? withLink(text, button, link) : text,
    template: kind === "welcome" && emailIsKnown ? "welcome_email_known" : kind,
    values,
  };
}

// The same texts the way Meta wants them for its approval, each with an example.
export function templates(example: Arrival, house: House) {
  const kinds = Object.keys(TEXTS) as Kind[];
  const all = kinds.flatMap((kind) => (kind === "welcome" ? [{ ...example, email: "" }, example] : [example]).map((guest) => ({ kind, guest })));
  return all.map(({ kind, guest }) => {
    const { template, values, button } = writeMessage(kind, guest, house);
    return {
      name: template,
      language: "en",
      category: "UTILITY",
      parameter_format: "named",
      components: [
        {
          type: "BODY",
          text: pattern(kind, isRealEmail(guest.email), house.name).replace(/\{(\w+)\}/g, "{{$1}}"),
          example: { body_text_named_params: Object.entries(values).map(([param_name, example]) => ({ param_name, example })) },
        },
        ...(button ? [{ type: "BUTTONS", buttons: [{ type: "URL", text: button.words, url: `${APP}/g/{{1}}`, example: [button.link] }] }] : []),
      ],
    };
  });
}
