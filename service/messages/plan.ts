// What a guest gets next, and when.
//
// The front desk sees it on the page Arrivals and sends it from there. Once WhatsApp is connected, it goes
// out by itself (see send.ts). The messages are data, staff change them. Here stands what their moments
// mean.
import pool from "../../db";
import { BadInput } from "../ordering/errors";
import { clock as spoken, DAY, MINUTE, minutesOf, startOfDay } from "../ordering/hours";
import { isRealEmail } from "../ordering/mail";
import { Arrival, arrivalOf, arrivesAt, readGuests, Sent, whoLeft } from "./arrivals";
import { about, Moment } from "./originals";
import { companyNumbers, spaced, whatsAppNumber } from "./phone";
import { MessageSettings, messageSettings } from "./settings";
import { isOwn, Message, readTexts } from "./texts";
import { Said, saidAbout, Trip } from "./trips";
import { isConnected } from "./whatsapp";
import { fits } from "./who";
import { carIn, write } from "./write";

const HOUR = 60 * MINUTE;
export const HALF_A_DAY = 12 * HOUR;
const PAUSE = 30 * MINUTE;

// ---- What became of a message

const TOLD = ["sending", "sent", "delivered", "read", "by_hand", "by_email"];
export const whenSent = ({ at }: Sent) => new Date(at).getTime();

// Still "sending" after two minutes: the server stopped at that moment, and nobody knows whether it went out.
export const stateOf = (sent: Sent) => (sent.state === "sending" && Date.now() - whenSent(sent) > 2 * MINUTE ? "failed" : sent.state);
const wasTold = (sent: Sent | undefined) => sent !== undefined && TOLD.includes(stateOf(sent));

const saysOther = ({ car }: Sent, trip: Trip) => {
  const now = saidAbout(trip);
  return Object.entries(car ?? {}).some(([part, said]) => said !== now[part as keyof Said]);
};

// A cancelled pick-up is noted as a car that nothing is known about any more.
const NO_CAR: Partial<Said> = {};
const isGone = ({ car }: Sent) => car !== null && Object.keys(car).length === 0;
const isNews = (last: Sent, trip: Trip | null) => (trip ? isGone(last) || saysOther(last, trip) : !isGone(last));

// What the guest knows about the car. A change that the front desk skipped counts as well: it is not to
// be told. But often a trip is deleted only to enter it anew, and then the skipped end of it doesn't count.
function lastAboutTheCar({ sent, trip }: Arrival): Sent | null {
  const all = Object.values(sent).filter(({ car }) => car);
  if (!all.some(wasTold)) return null;
  return all.filter((one) => wasTold(one) || (one.state === "skipped" && !(trip && isGone(one)))).reduce((a, b) => (whenSent(a) > whenSent(b) ? a : b));
}

// The pick-up that a guest still counts on, although it is not planned any more.
function toldTrip(last: Sent | null): Trip | null {
  const { at, place, driver, car } = last?.car ?? {};
  if (!at || !place) return null;
  const [name, phone] = (driver ?? "").split(", ");
  return { id: null, at: new Date(at), place, driver: name || null, driver_phone: phone ?? null, car: car || null, number: null };
}
export const asTold = ({ at }: Pick<Message, "at">, guest: Arrival): Arrival =>
  at === "car_removed" && !guest.trip ? { ...guest, trip: toldTrip(lastAboutTheCar(guest)) } : guest;

// Some messages can come round again: for another email ID, another check-out time, another photo.
export function occasionOf(at: Moment, guest: Arrival): string | null {
  if (at === "email_known") return guest.email.toLowerCase();
  if (at === "before_checkout") return guest.checkout.toISOString();
  if (at === "new_photo") return guest.photo_refused_at?.toISOString() ?? null;
  return null;
}
function became({ kind, at }: Message, guest: Arrival): Sent | null {
  const sent = guest.sent[kind];
  if (!sent || sent.details !== occasionOf(at, guest)) return null;
  if (at !== "car_changed" && at !== "car_removed") return sent;
  // The car can change once more, or be cancelled once more, and that is news again.
  const isOld = isNews(sent, guest.trip) || Object.values(guest.sent).some((one) => one.car && wasTold(one) && whenSent(one) > whenSent(sent));
  return isOld ? null : sent;
}

// ---- When it is due

// "2 hours before the arrival" counts back from it. Days are counted in whole ones, to a clock time in India.
function shifted({ at, n, unit, clock }: Message, moment: number): number {
  const way = at.startsWith("before") ? -1 : 1;
  if (unit !== "days") return moment + way * n * (unit === "hours" ? HOUR : MINUTE);
  return startOfDay(moment) + way * n * DAY + minutesOf(clock) * MINUTE;
}

// After `until` it would only confuse.
function timeOf(message: Message, guest: Arrival, all: Message[], ride: number): { from: number; until: number } | null {
  const { at } = message;
  const { trip, sent, booked_at, photo_refused_at } = guest;
  const isHere = Boolean(guest.arrived_at);
  if (Boolean(about(at).here) !== isHere) return null;
  const arrives = arrivesAt(guest, ride);
  const checkout = guest.checkout.getTime();

  if (at === "booked") {
    const later = all.some((other) => !["booked", "email_known", "email_sent", "photo_sent"].includes(other.at) && wasTold(sent[other.kind]));
    return booked_at && !later ? { from: booked_at.getTime(), until: arrives } : null;
  }
  if (at === "email_known") return booked_at && isRealEmail(guest.email) ? { from: booked_at.getTime(), until: arrives } : null;
  if (at === "new_photo") return photo_refused_at && !guest.front ? { from: photo_refused_at.getTime(), until: arrives + HALF_A_DAY } : null;
  if (at === "before_arrival") return { from: shifted(message, arrives), until: arrives + HOUR };
  if (at === "car_changed" || at === "car_removed") {
    const last = lastAboutTheCar(guest);
    const pickUp = asTold(message, guest).trip?.at.getTime();
    return last && pickUp && Boolean(trip) === (at === "car_changed") && isNews(last, trip) ? { from: whenSent(last), until: pickUp + HOUR } : null;
  }
  if (about(at).car) {
    if (!trip) return null;
    const pickUp = trip.at.getTime();
    return { from: shifted(message, pickUp), until: Math.max(shifted(message, pickUp), pickUp) + HOUR };
  }
  if (at === "before_checkout") {
    const from = shifted(message, checkout);
    return from >= startOfDay(arrives) ? { from, until: checkout } : null; // else a short stay would begin with it
  }
  if (at === "after_checkout") return guest.changed_rooms ? null : { from: shifted(message, checkout), until: shifted(message, checkout) + HALF_A_DAY };
  if (!guest.arrival_noted) return null; // here since before there was this page
  if (at === "arrived") return { from: arrives, until: arrives + HALF_A_DAY };
  if (at === "after_arrival") return { from: shifted(message, arrives), until: shifted(message, arrives) + HALF_A_DAY };
  return null; // an answer, see inbox.ts
}

// "1 hour before the pick-up"
export function whenOf({ at, n, unit, clock }: Message): string {
  const { words, timed } = about(at);
  if (!timed) return words;
  return `${n} ${n === 1 ? unit.slice(0, -1) : unit} ${words}${unit === "days" ? ` at ${spoken(startOfDay(0) + minutesOf(clock) * MINUTE)}` : ""}`;
}
// These don't come on the heels of another message.
const PAUSED: Moment[] = ["before_arrival", "after_arrival", "before_checkout", "after_checkout"];

const needsDriver = ({ at, text }: Pick<Message, "at" | "text">) => Boolean(about(at).car) && at !== "car_removed" && text.includes("{driver}");

export type Planned = {
  kind: string;
  name: string;
  from: number;
  until: number;
  due: boolean; // the clock of a computer at the front desk is often some seconds behind
  waits: boolean; // for the driver
  failed: boolean; // it did not go out, or nobody knows. Only the front desk sends it once more
  by_itself: boolean;
};

// Everything a guest still gets. First what is to be done now, then what waits for the driver, then the rest.
export function planFor(guest: Arrival, all: Message[], { ride, remind }: Pick<MessageSettings, "ride" | "remind">, now = Date.now()): Planned[] {
  const told = Object.entries(guest.sent).filter(([kind, sent]) => wasTold(sent) && !all.some((one) => one.kind === kind && about(one.at).email));
  const lastWord = Math.max(guest.booked_at?.getTime() ?? 0, ...told.map(([, sent]) => whenSent(sent))) + PAUSE;
  const planned = all.flatMap((message) => {
    const { kind, name, at } = message;
    const time = message.on && fits(message.who, asTold(message, guest), ride) ? timeOf(message, guest, all, ride) : null;
    const before = became(message, guest);
    const failed = before !== null && ["failed", "no_whatsapp"].includes(stateOf(before));
    if (!time || (before && !failed)) return [];
    const from = PAUSED.includes(at) ? Math.max(time.from, lastWord) : time.from;
    if (Math.max(from, now) >= time.until) return [];
    const waits = needsDriver(message) && !guest.trip?.driver;
    const rank = waits ? (isPressing(guest, remind, now) ? 1 : 3) : from > now ? 4 : about(at).car ? 0 : 2;
    return [{ kind, name, from, until: time.until, due: from <= now, waits, failed, by_itself: message.by_itself && !failed, rank }];
  });
  // Of two that can go out now the newer one matters more.
  return planned.sort((a, b) => a.rank - b.rank || (a.rank < 3 ? b.from - a.from : a.from - b.from)).map(({ rank, ...one }) => one);
}

// The pick-up is soon and still has no driver.
export function isPressing({ trip, arrived_at }: Arrival, remind: number, now: number): boolean {
  const pickUp = trip?.at.getTime() ?? 0;
  return Boolean(trip && !trip.driver && !arrived_at) && pickUp - remind * MINUTE <= now && now < pickUp + HOUR;
}

// Whether the front desk has to tap. What is long overdue looks odd when it comes by itself.
export const isOverdue = (at: Moment, from: number, now: number) => !about(at).car && now - from >= HOUR;
export function needsTap({ kind, from, waits, failed, by_itself }: Planned, all: Message[], settings: MessageSettings, now: number): boolean {
  if (from > now || waits) return false;
  const { at } = all.find((one) => one.kind === kind)!;
  const goesByItself = by_itself && (about(at).email || (isConnected && settings.by_itself));
  return failed || !goesByItself || isOverdue(at, from, now);
}

// Who left and gets something between these two moments. That can be weeks after the check-out, so only
// the stays are looked up that ended so long before.
export async function whoLeftAndGets(all: Message[], from: number, to: number, now: number): Promise<Arrival[]> {
  const midnight = startOfDay(from);
  const after = all.filter(({ on, at }) => on && at === "after_checkout").map((message) => shifted(message, midnight) - midnight);
  const found = await Promise.all(after.map((time) => whoLeft(from - time - HALF_A_DAY, Math.min(to - time + DAY, now))));
  return [...new Map(found.flat().map((guest) => [guest.booking_id, guest])).values()];
}

// ---- Where it goes

export type To = { number: string } | { problem: "none" | "unclear" | "company" };
export function numberOf(guest: Arrival, companies: Set<string>): To {
  const number = whatsAppNumber(guest.phone);
  if (!number) return { problem: /\d/.test(guest.phone) ? "unclear" : "none" };
  return companies.has(number) ? { problem: "company" } : { number };
}

// ---- One message to one guest

export async function findGuest(booking_id: string): Promise<Arrival> {
  const guest = await arrivalOf(booking_id);
  if (!guest) throw new BadInput("This booking is not there any more. Please reload the page.");
  return guest;
}

export async function findMessage(kind: string, all?: Message[]): Promise<Message> {
  const message = (all ?? (await readTexts())).find((one) => one.kind === kind);
  if (!message) throw new BadInput(isOwn(kind) ? "This message is not there any more. Please reload the page." : "This message is not known.");
  return message;
}

// By a tap it can go out before its time or a second time, but never without what belongs in it.
export function whyNotNow(message: Message, guest: Arrival): string | null {
  const { at, text } = message;
  const { here, car, answer } = about(at);
  const isOver = guest.checkout.getTime() <= Date.now();
  if (answer) return "This one is an answer to a guest.";
  if (isOver ? at !== "after_checkout" : at === "after_checkout") return isOver ? "This stay is over." : "This message is for the time after the stay.";
  if (here && !guest.arrived_at) return "The guest gets this message after the arrival.";
  if (at === "car_removed" && guest.trip) return "This pick-up is still planned.";
  if (car && !asTold(message, guest).trip) return at === "car_removed" ? "This guest doesn't know of a pick-up." : "Please enter the pick-up first.";
  if (needsDriver({ at, text }) && !guest.trip?.driver) return "Please choose the driver first.";
  return null;
}
export function refuseIfSenseless(message: Message, guest: Arrival) {
  const why = whyNotNow(message, guest);
  if (why) throw new BadInput(why);
}

// What a message that is not planned waits for. Null: this guest doesn't get it.
export function waitsFor(message: Message, guest: Arrival, { ride }: MessageSettings): { needs: "car" | "email" | "arrival" | null; from: number | null } | null {
  const { at, on, who } = message;
  const { here, car } = about(at);
  const later = here ? { ...guest, front: guest.front ?? "later" } : guest; // checked in by then
  const isOver = guest.checkout.getTime() <= Date.now();
  if (!on || isOver || !fits(who, later, ride) || ["car_changed", "car_removed", "new_photo"].includes(at) || (guest.arrived_at && !here)) return null;
  if (here && !guest.arrived_at) return { needs: "arrival", from: at.endsWith("checkout") ? shifted(message, guest.checkout.getTime()) : null };
  if (car && !guest.trip) return { needs: "car", from: null };
  if (at === "email_known" && !isRealEmail(guest.email)) return { needs: "email", from: null };
  return at === "after_checkout" ? null : { needs: null, from: null };
}

// The ready text, to look at before it goes out. Without a kind the one that is next, after a trip the
// next one about the car.
export async function prepareMessage(booking_id: string, wanted: string | null, onlyCar = false) {
  const [guest, all, companies, settings] = await Promise.all([findGuest(booking_id), readTexts(), companyNumbers(), messageSettings()]);
  const planned = planFor(guest, all, settings);
  const isNext = ({ kind }: Planned) => {
    const { email, car } = about(all.find((one) => one.kind === kind)!.at);
    return !email && (car || !onlyCar);
  };
  const kind = wanted ?? planned.find(isNext)?.kind;
  if (!kind) return { kind: null };
  const message = await findMessage(kind, all);
  const plan = planned.find((one) => one.kind === kind) ?? null;
  const head = { kind, name: message.name, at: message.at, when: whenOf(message), guest: guest.name, plan };
  if (plan?.waits && !wanted) return { ...head, remind_at: guest.trip!.at.getTime() - settings.remind * MINUTE };
  refuseIfSenseless(message, guest);
  const { text, button, by_hand } = write(message, asTold(message, guest), settings);
  const to = numberOf(guest, companies);
  return {
    ...head,
    text,
    button,
    by_hand,
    to,
    shown: "number" in to ? spaced(to.number) : null,
    email: about(message.at).email ? guest.email : null,
    seen: guest.sent[kind]?.at ?? null,
    connected: isConnected,
    by_itself: settings.by_itself && isConnected && Boolean(plan?.by_itself),
  };
}

// Two guests on one number who would read the same get it once.
async function whoElseReadsIt(guest: Arrival, message: Message, all: Message[], settings: MessageSettings, now: number): Promise<Arrival[]> {
  const number = whatsAppNumber(guest.phone);
  const planned = (other: Arrival) => planFor(other, all, settings, now).find(({ kind }) => kind === message.kind);
  const reads = (other: Arrival) => {
    const { pattern, values, button } = write(message, asTold(message, other), settings, now);
    return JSON.stringify([pattern, { ...values, name: "" }, button?.words]);
  };
  const from = planned(guest)?.from ?? now;
  return (await readGuests(now)).filter((other) => {
    if (other.booking_id === guest.booking_id || !number || whatsAppNumber(other.phone) !== number) return false;
    const due = planned(other);
    return Boolean(due && !due.waits && Math.abs(due.from - from) < HALF_A_DAY) && reads(other) === reads(guest);
  });
}

// Writes down that a message goes out now, or what else became of it. `seen` is the last one of its kind
// that whoever sends it knows of. Gives back the bookings it counts for. None: somebody was faster, by
// another tap or by the clock.
export async function noteMessage(guest: Arrival, message: Message, state: "sending" | "by_hand" | "skipped", seen: string | null, now = Date.now()): Promise<string[]> {
  const write = async (one: Arrival, before: string | null) => {
    const { rowCount } = await pool.query(
      `INSERT INTO messages (booking_id, kind, state, details, car) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (booking_id, kind) DO UPDATE SET state = excluded.state, details = excluded.details, car = excluded.car, at = now(), wa_id = NULL
         WHERE messages.at = $6::timestamptz OR (messages.state = 'sending' AND messages.at < now() - interval '2 minutes')`,
      [one.booking_id, message.kind, state, occasionOf(message.at, one), JSON.stringify(message.at === "car_removed" ? NO_CAR : carIn(message.text, one)), before]
    );
    return rowCount ? [one.booking_id] : [];
  };
  const own = await write(guest, seen);
  if (own.length === 0 || state === "skipped" || about(message.at).email) return own;
  const [all, settings] = await Promise.all([readTexts(), messageSettings()]);
  const others = await whoElseReadsIt(guest, message, all, settings, now);
  return [...own, ...(await Promise.all(others.map((other) => write(other, other.sent[message.kind]?.at ?? null)))).flat()];
}
