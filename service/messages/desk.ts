// What the front desk sees of the messages: the page Arrivals, what waits now, and everything that one
// guest got and still gets.
import { DAY, startOfDay } from "../ordering/hours";
import { isRealEmail } from "../ordering/mail";
import { Arrival, arrivesAt, readGuests } from "./arrivals";
import { Chat, isOff, isQuiet, readChats } from "./chats";
import { about } from "./originals";
import { companyNumbers, spaced, whatsAppNumber } from "./phone";
import { findGuest, HALF_A_DAY, isPressing, needsTap, numberOf, Planned, planFor, stateOf, whenOf, waitsFor, whenSent, whoLeftAndGets, whyNotNow } from "./plan";
import { MessageSettings, messageSettings } from "./settings";
import { Message, readTexts } from "./texts";
import { saidAbout, Trip } from "./trips";
import { isConnected, trouble } from "./whatsapp";

const chatOf = (guest: Arrival, chats: Map<string, Chat>) => chats.get(whatsAppNumber(guest.phone) ?? "");
const chatsWith = (guests: Arrival[]) => readChats(guests.flatMap((guest) => whatsAppNumber(guest.phone) ?? []));

const shownTrip = (trip: Trip | null) => {
  if (!trip) return null;
  const { place, car } = saidAbout(trip);
  return { id: trip.id, at: trip.at, driver: trip.driver, place, car: trip.number ?? car };
};

// ---- The page Arrivals

export async function readArrivalsPage(at: number, now = Date.now()) {
  const [guests, all, companies, settings] = await Promise.all([readGuests(now), readTexts(), companyNumbers(), messageSettings()]);
  const day = startOfDay(at);
  const isToday = startOfDay(now) === day;
  const late = isToday ? now - HALF_A_DAY : day; // who should have come and is still on the way
  const isOnDay = (time: number) => time >= day && time < day + DAY;
  const comes = (guest: Arrival) => [guest.due.getTime(), guest.arrives.getTime(), arrivesAt(guest, settings.ride)]; // after midnight is on both days
  const arriving = guests.filter((guest) => comes(guest).some((time) => isOnDay(time) || (!guest.arrived_at && time >= late && time < day)));

  const left = await whoLeftAndGets(all, day, day + DAY, now);
  const chats = await chatsWith([...guests, ...left]);
  const names = new Map(all.map(({ kind, name }) => [kind, name]));
  const sendsEmail = all.some(({ at, on }) => at === "email_known" && on);

  const shown = (guest: Arrival) => {
    const { booking_id, name, company, room, checkout, front, back, arrived_at } = guest;
    const chat = chatOf(guest, chats);
    const newest = Object.entries(guest.sent)
      .filter(([kind]) => names.has(kind))
      .sort(([, a], [, b]) => whenSent(b) - whenSent(a))[0];
    const next = planFor(guest, all, settings, now)[0] ?? null;
    return {
      booking_id,
      name,
      company,
      room,
      arrives: arrivesAt(guest, settings.ride),
      checkout,
      front,
      back,
      arrived_at,
      trip: shownTrip(guest.trip),
      ordered: guest.ordered,
      has_email: isRealEmail(guest.email) || !sendsEmail, // without the booking confirmation nobody misses it
      to: numberOf(guest, companies),
      next: next && { ...next, tap: needsTap(next, all, settings, now) },
      last: newest ? { kind: newest[0], name: names.get(newest[0]), state: stateOf(newest[1]), at: newest[1].at } : null,
      quiet_until: isQuiet(chat, now) ? chat?.quiet_until : null,
      off: isOff(chat, now),
      stopped: Boolean(chat?.stopped),
    };
  };
  type Shown = ReturnType<typeof shown>;
  const byArrival = (a: Shown, b: Shown) => a.arrives - b.arrives;
  const wanted = ({ next, last }: Shown) => (next && next.from < day + DAY) || (last && isOnDay(new Date(last.at).getTime()));
  const others = guests.filter((guest) => !arriving.includes(guest));
  return {
    connected: isConnected,
    trouble,
    by_itself: settings.by_itself,
    guests: arriving.map(shown).sort(byArrival),
    here: [...left, ...others.filter(({ arrived_at }) => arrived_at)].map(shown).filter(wanted).sort((a, b) => a.checkout.getTime() - b.checkout.getTime()),
    // Whoever comes another day and gets something now, such as the welcome of a booking made today.
    later: isToday ? others.filter(({ arrived_at }) => !arrived_at).map(shown).filter(({ next, off, stopped, to }) => next?.tap && !off && !stopped && "number" in to).sort(byArrival) : [],
  };
}

// ---- What waits now

// For the number beside Arrivals in the menu and the bar at the bottom of every page: messages that go
// out with a tap, and pick-ups that are soon and have no driver.
export type Waiting = {
  what: "message" | "driver";
  booking_id: string;
  names: string[]; // two who share a car need one driver
  kind: string | null;
  message: string | null;
  at: string | null; // its moment
  failed: boolean;
  about_car: boolean;
  trip: string | null;
  pick_up: number | null;
};

export async function whatWaits(now = Date.now()): Promise<Waiting[]> {
  const [guests, all, companies, settings] = await Promise.all([readGuests(now), readTexts(), companyNumbers(), messageSettings()]);
  guests.push(...(await whoLeftAndGets(all, now, now, now)));
  const chats = await chatsWith(guests);
  const waiting: (Waiting & { from: number })[] = [];

  for (const guest of guests) {
    const chat = chatOf(guest, chats);
    if (isOff(chat, now)) continue; // the front desk does this chat
    const { booking_id, name, trip } = guest;
    const pick_up = trip && !guest.arrived_at ? trip.at.getTime() : null;
    const one = { booking_id, trip: trip?.id ?? null, pick_up };
    if (trip && isPressing(guest, settings.remind, now)) {
      const same = waiting.find((other) => other.what === "driver" && other.trip === trip.id);
      if (same) same.names.push(name);
      else waiting.push({ ...one, what: "driver", names: [name], kind: null, message: null, at: null, failed: false, about_car: true, from: trip.at.getTime() });
    }
    const next = planFor(guest, all, settings, now)[0];
    if (!next || !needsTap(next, all, settings, now) || chat?.stopped) continue;
    const { at } = all.find((message) => message.kind === next.kind)!;
    const { email, car } = about(at);
    if (!email && "problem" in numberOf(guest, companies)) continue;
    waiting.push({ ...one, what: "message", names: [name], kind: next.kind, message: next.name, at, failed: next.failed, about_car: Boolean(car), from: next.from });
  }
  // The next pick-up first, then what has waited longest.
  const order = ({ pick_up, from }: { pick_up: number | null; from: number }) => pick_up ?? now + DAY + from / DAY;
  return waiting.sort((a, b) => order(a) - order(b)).map(({ from, ...one }) => one);
}

// ---- One guest

// Every message this guest got or still gets, for the window "Messages to …".
export async function messagesOf(booking_id: string, now = Date.now()) {
  const [guest, all, companies, settings] = await Promise.all([findGuest(booking_id), readTexts(), companyNumbers(), messageSettings()]);
  const to = numberOf(guest, companies);
  const chat = (await chatsWith([guest])).get("number" in to ? to.number : "");
  const planned = planFor(guest, all, settings, now);
  const rows = all.flatMap((message) => {
    const { kind, name, at } = message;
    const { email, answer } = about(at);
    const [sent, plan] = [guest.sent[kind] ?? null, planned.find((one) => one.kind === kind) ?? null];
    const waiting = plan || sent || answer ? null : waitsFor(message, guest, settings);
    if (!sent && !plan && !waiting) return [];
    return {
      kind,
      name,
      email: Boolean(email),
      when: whenOf(message),
      sent: sent && { state: stateOf(sent), at: whenSent(sent) },
      plan: plan && { ...plan, tap: needsTap(plan, all, settings, now) },
      waiting,
      can: whyNotNow(message, guest) === null, // now, by a tap
    };
  });
  return {
    booking_id,
    name: guest.name,
    room: guest.room,
    arrived: Boolean(guest.arrived_at),
    to,
    shown: "number" in to ? spaced(to.number) : guest.phone,
    trip: shownTrip(guest.trip),
    connected: isConnected,
    by_itself: settings.by_itself,
    quiet_until: isQuiet(chat, now) ? chat?.quiet_until : null,
    off: isOff(chat, now),
    stopped: Boolean(chat?.stopped),
    messages: rows,
  };
}
