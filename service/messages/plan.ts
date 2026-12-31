// Which message a guest gets next, and when.
//
// The front desk sees it on the page Arrivals and sends it from there. Once WhatsApp is connected, the
// ones with a time go out by themselves (see send.ts).
import pool from "../../db";
import { BadInput } from "../ordering/errors";
import { Arrival, arrivalOf, arrivalsBetween, arrivalsOn, Sent, tripDetails } from "./arrivals";
import { isQuiet, readChats } from "./chats";
import { companyNumbers, spaced, whatsAppNumber } from "./phone";
import { messageSettings } from "./settings";
import { Kind, Message, writeMessage } from "./texts";
import { isConnected, trouble } from "./whatsapp";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export const aboutTheCar = (kind: Kind) => kind === "driver" || kind === "change";

// `from` is when it goes out. Without a time it waits: for the driver, or for the front desk.
// After `until` it would only confuse.
export type Next = { kind: Kind; from: number | null; until: number };

export function nextMessage({ arrives, arrived_at, front, trip, sent }: Arrival): Next | null {
  if (arrived_at) return sent.room ? null : { kind: "room", from: arrived_at.getTime(), until: arrived_at.getTime() + HOUR };
  if (trip) {
    const pickUp = new Date(trip.at).getTime();
    const told = sent.change ?? sent.driver;
    if (told) return told.details === tripDetails(trip) ? null : { kind: "change", from: null, until: pickUp + HOUR };
    return { kind: "driver", from: trip.driver && trip.number ? pickUp - HOUR : null, until: pickUp + HOUR };
  }
  if (sent.driver || sent.nocar || front) return null;
  // Not on the heels of the welcome, for somebody who books on the day itself.
  const welcomed = sent.welcome ? new Date(sent.welcome.at).getTime() + 30 * MINUTE : 0;
  return { kind: "nocar", from: Math.max(arrives.getTime() - 2 * HOUR, welcomed), until: arrives.getTime() };
}

// Where the messages of a guest go, or why nothing can be sent.
export type To = { number: string } | { problem: "none" | "unclear" | "company" };
export function numberOf(guest: Arrival, companies: Set<string>): To {
  const number = whatsAppNumber(guest.phone);
  if (!number) return { problem: /\d/.test(guest.phone) ? "unclear" : "none" };
  return companies.has(number) ? { problem: "company" } : { number };
}

// Still "sending" after two minutes: the server stopped at that moment, and nobody knows whether it went out.
const becameOf = ({ state, at }: Sent) => (state === "sending" && Date.now() - new Date(at).getTime() > 2 * MINUTE ? "failed" : state);

export async function readArrivalsPage(at: number) {
  const [guests, companies, { by_itself }] = await Promise.all([arrivalsOn(at), companyNumbers(), messageSettings()]);
  const chats = await readChats(guests.flatMap((guest) => whatsAppNumber(guest.phone) ?? []));
  return {
    connected: isConnected,
    trouble,
    by_itself,
    guests: guests.map((guest) => {
      const { trip, sent } = guest;
      const next = nextMessage(guest);
      const newest = Object.entries(sent).sort(([, a], [, b]) => new Date(b.at).getTime() - new Date(a.at).getTime())[0];
      const chat = chats.get(whatsAppNumber(guest.phone) ?? "");
      return {
        ...guest,
        sent: undefined,
        trip: trip && { at: trip.at, place: trip.place, driver: trip.driver, car: trip.car, number: trip.number },
        to: numberOf(guest, companies),
        next: next && next.until > Date.now() ? next : null,
        last: newest ? { kind: newest[0], state: becameOf(newest[1]), at: newest[1].at } : null,
        quiet_until: isQuiet(chat) ? chat?.quiet_until : null,
        stopped: Boolean(chat?.stopped),
      };
    }),
  };
}

export async function findGuest(booking_id: string): Promise<Arrival> {
  const guest = await arrivalOf(booking_id);
  if (!guest) throw new BadInput("This booking is not there any more. Please reload the page.");
  return guest;
}

// The ready text for one guest, to look at before it goes out.
export async function prepareMessage(booking_id: string, kind: Kind): Promise<Message & { to: To; shown: string | null }> {
  const [guest, companies, house] = await Promise.all([findGuest(booking_id), companyNumbers(), messageSettings()]);
  if (aboutTheCar(kind) && !(guest.trip?.driver && guest.trip.number)) throw new BadInput("Please choose the driver and the car first.");
  if (kind === "room" && !guest.arrived_at) throw new BadInput("The guest gets the room number after the arrival.");
  const to = numberOf(guest, companies);
  return { ...writeMessage(kind, guest, house), to, shown: "number" in to ? spaced(to.number) : null };
}

// Two guests on one number who come in the same car, or both without one, get one message about the way.
async function whoElseReadsIt(guest: Arrival, kind: Kind): Promise<string[]> {
  const number = whatsAppNumber(guest.phone);
  if (!number || !(kind === "nocar" || aboutTheCar(kind))) return [];
  const at = guest.arrives.getTime();
  return (await arrivalsBetween(at - 12 * HOUR, at + 12 * HOUR))
    .filter((other) => other.booking_id !== guest.booking_id && !other.arrived_at && whatsAppNumber(other.phone) === number)
    .filter((other) => other.trip?.at === guest.trip?.at && other.trip?.number === guest.trip?.number)
    .map((other) => other.booking_id);
}

// Writes down that a message goes out now, or what else became of it, with what it says about the car.
// Gives back the bookings it counts for. None: it went out before, by another tap or by the clock.
export async function noteMessage(guest: Arrival, kind: Kind, state: "sending" | "by_hand" | "skipped"): Promise<string[]> {
  const details = aboutTheCar(kind) && guest.trip ? tripDetails(guest.trip) : null;
  const write = async (bookings: string[]) => {
    const { rows } = await pool.query(
      `INSERT INTO messages (booking_id, kind, state, details) SELECT id, $2, $3, $4 FROM unnest($1::text[]) AS id
       ON CONFLICT (booking_id, kind) DO UPDATE SET state = excluded.state, details = excluded.details, at = now(), wa_id = NULL
         WHERE messages.state IN ('skipped', 'by_hand', 'failed', 'no_whatsapp') OR messages.details IS DISTINCT FROM excluded.details
           OR (messages.state = 'sending' AND messages.at < now() - interval '2 minutes')
       RETURNING booking_id`,
      [bookings, kind, state, details]
    );
    return rows.map((row: { booking_id: string }) => row.booking_id);
  };
  const own = await write([guest.booking_id]);
  return own.length === 0 || state === "skipped" ? own : [...own, ...(await write(await whoElseReadsIt(guest, kind)))];
}
