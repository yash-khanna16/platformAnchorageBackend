// Who may become a customer: guests who agreed to offers, companies that asked for a rate and guest
// houses that asked for a demo. Nothing is sent to anybody from here.
import pool from "../../db";
import { BadInput } from "../ordering/errors";
import type { Offers } from "./bookings";
import { count, minuteOf } from "./days";
import { House, readHouse } from "./house";
import { foundText, Source } from "./source";

export const STATES = ["new", "called", "offered", "won", "lost"] as const;
export type State = (typeof STATES)[number];

export type Customer = {
  id: string; // of the request, or of a booking of the guest
  kind: "offers" | "company" | "demo";
  name: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  since: string; // when they agreed or asked: "2026-12-31T19:52"
  found: string | null; // where they found us, as staff say it. null: nobody knows
  about: string; // what they wrote
  stay?: { typeName: string; from: string; to: string; count: number }; // the last one, and how many bookings
  agreed?: { words: string; ticked: boolean }; // the words beside the box. `ticked`: by the guest, not from the start
  state?: State; // how far we are. Guests who get offers have none
  reason?: string; // why it is lost
  byDesk?: boolean; // typed in by the desk
};

export async function listCustomers(): Promise<Customer[]> {
  const [guests, requests] = await Promise.all([readGuests(await readHouse()), readRequests()]);
  return [...guests, ...requests].sort((a, b) => (a.since < b.since ? 1 : -1));
}

// ---- Guests who agreed to offers

type Row = {
  id: string; name: string; phone: string; email: string; company: string | null; type: string; cancelled: boolean; unchecked: boolean;
  offers: Offers | null; offers_text: string; source: Source | null; created_at: Date; from: string; to: string; stopped_at: Date | null;
};

async function readGuests({ types }: House): Promise<Customer[]> {
  const { rows } = await pool.query(
    `SELECT w.id, w.name, w.phone, lower(w.email) AS email, w.company, w.type, w.status = 'cancelled' AS cancelled, w.unchecked, w.offers, w.offers_text, w.source, w.created_at,
       r.from, r.to, s.stopped_at
     FROM website_bookings w
       LEFT JOIN website_offers_stopped s ON s.email = lower(w.email)
       LEFT JOIN LATERAL (SELECT min(check_in)::text AS from, max(check_out)::text AS to FROM website_rooms WHERE website_id = w.id AND NOT removed) r ON true
     WHERE lower(w.email) IN (SELECT lower(email) FROM website_bookings WHERE offers IN ('left', 'yes'))
     ORDER BY w.created_at`
  );
  const guests = new Map<string, Row[]>();
  for (const row of rows) guests.set(row.email, [...(guests.get(row.email) ?? []), row]);
  return [...guests.values()].flatMap((bookings) => {
    const agreed = agreement(bookings);
    if (!agreed) return [];
    const last = bookings[bookings.length - 1];
    const stays = bookings.filter(({ cancelled }) => !cancelled);
    const stay = stays[stays.length - 1];
    return [
      {
        id: last.id,
        kind: "offers",
        name: last.name,
        company: last.company,
        phone: last.phone,
        email: last.email,
        since: minuteOf(agreed.created_at.getTime()),
        found: foundText(bookings.map(({ source }) => source).find(Boolean) ?? null),
        about: stay ? "" : "Booking cancelled",
        stay: stay && { typeName: types.find(({ id }) => id === stay.type)?.name ?? stay.type, from: stay.from, to: stay.to, count: stays.length },
        agreed: { words: agreed.offers_text, ticked: agreed.offers === "yes" },
      } as Customer,
    ];
  });
}

// The booking with which this guest agreed, or undefined. What they said themselves counts most: a tick they
// set, a tick they took away, or that they asked us to stop. A box that was ticked from the start and left so
// counts only for somebody who never said no. `bookings`: of one guest, the oldest first.
export function agreement(bookings: Pick<Row, "offers" | "offers_text" | "created_at" | "unchecked" | "stopped_at">[]) {
  const [{ stopped_at }] = bookings;
  const said = bookings
    .map((booking) => ({ booking, at: booking.created_at.getTime(), what: booking.offers }))
    .concat(stopped_at ? [{ booking: bookings[0], at: stopped_at.getTime(), what: "no" }] : [])
    // An email that nobody checked may be somebody else's.
    .filter(({ what, booking }) => what === "no" || (what && !booking.unchecked))
    .sort((a, b) => a.at - b.at);
  const no = said.map(({ what }) => what).lastIndexOf("no");
  const after = said.slice(no + 1).reverse();
  return (after.find(({ what }) => what === "yes") ?? (no < 0 ? after[0] : undefined))?.booking;
}

// ---- Companies and guest houses

async function readRequests(): Promise<Customer[]> {
  const { rows } = await pool.query("SELECT * FROM website_requests WHERE removed_at IS NULL");
  return rows.map(({ id, topic, name, company, phone, email, rooms, message, created_at, source, found, state, reason, by_desk }: any) => ({
    id,
    kind: topic === "software" ? "demo" : "company",
    name,
    company,
    phone,
    email,
    since: minuteOf(created_at.getTime()),
    found: found ?? foundText(source),
    about: [rooms && count(rooms, "room"), message].filter(Boolean).join(". "),
    state,
    reason: reason ?? undefined,
    byDesk: by_desk || undefined,
  }));
}

export type NewCustomer = Pick<Customer, "id" | "name" | "company" | "phone" | "email" | "found" | "about"> & { kind: "company" | "demo" };

// Somebody who called or wrote. The desk knows, so no email goes out.
export async function addCustomer({ id, kind, name, company, phone, email, found, about }: NewCustomer): Promise<void> {
  await pool.query(
    `INSERT INTO website_requests (id, topic, name, company, phone, email, found, message, by_desk) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)
     ON CONFLICT (id) DO NOTHING`,
    [id, kind === "demo" ? "software" : "company", name, company, phone, email, found, about || null]
  );
}

const GONE = "This is not on the list any more. Please reload the page.";

export async function moveCustomer(id: string, state: State, reason: string | null): Promise<void> {
  const { rowCount } = await pool.query("UPDATE website_requests SET state = $2, reason = $3 WHERE id = $1 AND removed_at IS NULL", [id, state, state === "lost" ? reason : null]);
  if (!rowCount) throw new BadInput(GONE);
}

// Takes a request off the list. A guest gets no more offers, whatever their other bookings say.
export async function stopCustomer(id: string): Promise<void> {
  const request = await pool.query("UPDATE website_requests SET removed_at = coalesce(removed_at, now()) WHERE id = $1", [id]);
  if (request.rowCount) return;
  const guest = await pool.query(
    `INSERT INTO website_offers_stopped (email) SELECT lower(email) FROM website_bookings WHERE id = $1
     ON CONFLICT (email) DO UPDATE SET stopped_at = now()`,
    [id]
  );
  if (!guest.rowCount) throw new BadInput(GONE);
}
