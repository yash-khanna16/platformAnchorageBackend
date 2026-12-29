// What staff decide about the website: which rooms it sells, at what price, on which days, and
// whether it takes bookings at all. Until they have, it sells nothing.
import type { PoolClient } from "pg";
import pool from "../../db";
import { BadInput } from "../ordering/errors";
import { isDay, nightsOf, tonight } from "./days";
import { House, readHouse, RoomType } from "./house";

// For one room and one night, before GST. A plan without a price is not sold.
export type Plan = "room" | "breakfast";
export type Prices = Record<Plan, number | null>;
type ForType = { rooms: string[]; prices: Prices };
type Days = { from: string; to: string }; // both days included

export type WebsiteSettings = {
  open: boolean;
  types: Record<string, ForType>; // by the id of the room type
  other: (Days & { type: string; prices: Prices })[]; // other prices on some days
  closed: Days[];
};

type Db = Pick<PoolClient, "query">;
const KEY = "website";
const NOTHING: WebsiteSettings = { open: false, types: {}, other: [], closed: [] };
const EMPTY: ForType = { rooms: [], prices: { room: null, breakfast: null } };

export async function readSettings(db: Db = pool): Promise<WebsiteSettings> {
  const { rows } = await db.query("SELECT value FROM settings WHERE key = $1", [KEY]);
  return rows[0]?.value ?? NOTHING;
}

export const settingsOf = ({ types }: WebsiteSettings, type: string): ForType => types[type] ?? EMPTY;

export function priceOn(settings: WebsiteSettings, type: string, plan: Plan, night: string): number | null {
  const other = settings.other.find((one) => one.type === type && one.from <= night && one.to >= night);
  return other?.prices[plan] ?? settingsOf(settings, type).prices[plan];
}

export const isClosed = ({ closed }: WebsiteSettings, from: string, to: string): boolean =>
  nightsOf(from, to).some((night) => closed.some((days) => days.from <= night && days.to >= night));

// ---- Changed by staff

const LEAST = 500; // a night below or above is a slip of the keyboard
const MOST = 50000;

function readPrices(value: any, what: string): Prices {
  const price = (plan: Plan) => {
    const amount = value?.[plan] ?? null;
    if (amount !== null && (!Number.isInteger(amount) || amount < LEAST || amount > MOST)) {
      throw new BadInput(`Please check the price for ${what}. It has to be between ₹${LEAST} and ₹${MOST.toLocaleString("en-IN")} a night.`);
    }
    return amount;
  };
  return { room: price("room"), breakfast: price("breakfast") };
}

function readDays(value: any): Days {
  if (!isDay(value?.from) || !isDay(value?.to)) throw new BadInput("Please fill in both days.");
  if (value.to < value.from) throw new BadInput("The last day is before the first one.");
  return { from: value.from, to: value.to };
}

const list = (value: unknown): any[] => {
  if (!Array.isArray(value) || value.length > 200) throw new BadInput("Something is missing. Please reload the page.");
  return value;
};

export function checkSettings(value: any, roomTypes: RoomType[]): Omit<WebsiteSettings, "open"> {
  const taken = new Set<string>();
  const types: WebsiteSettings["types"] = {};
  for (const { id, name } of roomTypes) {
    const rooms = list(value?.types?.[id]?.rooms).map(String);
    for (const room of rooms) {
      if (taken.has(room)) throw new BadInput(`Room ${room} is in the list twice.`);
      taken.add(room);
    }
    types[id] = { rooms, prices: readPrices(value.types[id].prices, name) };
  }

  const nameOf = (type: unknown) => roomTypes.find(({ id }) => id === type)?.name;
  const other = list(value.other).map((one) => {
    const name = nameOf(one?.type);
    if (!name) throw new BadInput("Please choose the room type for the other prices.");
    const prices = readPrices(one.prices, `${name} on these days`);
    if (prices.room === null && prices.breakfast === null) throw new BadInput(`Please enter the other price for ${name}, or remove the line.`);
    return { ...readDays(one), type: one.type as string, prices };
  });
  for (const [index, one] of other.entries()) {
    const twice = other.slice(index + 1).some((two) => two.type === one.type && two.from <= one.to && two.to >= one.from);
    if (twice) throw new BadInput(`${nameOf(one.type)} has two other prices for the same days.`);
  }
  return { types, other, closed: list(value.closed).map(readDays) };
}

const mostGuests = (types: RoomType[], limits: House["limits"]) => Math.max(1, ...types.map(({ takes }) => takes)) * limits.rooms;

export type ForStaff = WebsiteSettings & {
  saved: string | null; // which version a page shows, see saveSettings
  roomTypes: { id: string; name: string }[];
  allRooms: string[];
  links: { website: string; guests: number; nights: number; daysAhead: number }; // what a link to a booking can hold
};

// Days that are over and rooms that are gone are left out. The next change forgets them for good.
export async function readForStaff(now = Date.now()): Promise<ForStaff> {
  const [{ types, website, times, limits }, { rows: kept }, { rows: rooms }] = await Promise.all([
    readHouse(),
    pool.query("SELECT value, modified_at::text AS saved FROM settings WHERE key = $1", [KEY]),
    pool.query("SELECT room FROM rooms WHERE active ORDER BY room"),
  ]);
  const settings: WebsiteSettings = kept[0]?.value ?? NOTHING;
  const allRooms = rooms.map(({ room }: { room: string }) => room);
  const ahead = ({ to }: Days) => to >= tonight(now, times);
  const sells = ({ rooms, prices }: ForType) => ({ rooms: rooms.filter((room) => allRooms.includes(room)), prices });
  return {
    ...settings,
    other: settings.other.filter(ahead),
    closed: settings.closed.filter(ahead),
    types: Object.fromEntries(types.map(({ id }) => [id, sells(settingsOf(settings, id))])),
    saved: Object.keys(settings.types).length > 0 ? kept[0].saved : null, // with the switch alone nothing is saved yet
    roomTypes: types.map(({ id, name }) => ({ id, name })),
    allRooms,
    links: { website, guests: mostGuests(types, limits), nights: limits.nights, daysAhead: limits.daysAhead },
  };
}

// Pages stay open for hours. One that was opened before somebody else's change can't undo it.
export async function saveSettings(value: any): Promise<ForStaff> {
  const settings = checkSettings(value, (await readHouse()).types);
  const chosen = Object.values(settings.types).flatMap(({ rooms }) => rooms);
  const { rows } = await pool.query("SELECT room FROM rooms WHERE active AND room = ANY($1)", [chosen]);
  const missing = chosen.find((room) => !rows.some((row: { room: string }) => row.room === room));
  if (missing) throw new BadInput(`Room ${missing} is not there any more.`);

  const { rowCount } = await pool.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value || jsonb_build_object('open', settings.value->'open'), modified_at = now()
     WHERE settings.modified_at::text = $3 OR ($3 = '' AND settings.value->'types' = '{}')`,
    [KEY, JSON.stringify({ open: false, ...settings }), value.saved ?? ""]
  );
  if (rowCount === 0) throw new BadInput("Somebody else changed this meanwhile. Please reload the page.");
  return readForStaff();
}

// The switch works at once, also on a page that is open since the morning.
export async function switchBookings(open: unknown): Promise<ForStaff> {
  if (typeof open !== "boolean") throw new BadInput("Please say if the website takes bookings.");
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = settings.value || jsonb_build_object('open', $3::boolean)`,
    [KEY, JSON.stringify({ ...NOTHING, open }), open]
  );
  return readForStaff();
}
