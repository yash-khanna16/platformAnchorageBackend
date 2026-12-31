// What staff decide about the website: which rooms it sells, at what price, on which days, and
// whether it takes bookings at all. Until they have, it sells nothing.
import type { PoolClient } from "pg";
import pool from "../../db";
import { BadInput } from "../ordering/errors";
import { count, isDay, nightsOf, tonight } from "./days";
import { readHouse, RoomType } from "./house";

// For one room and one night, before GST: first the price for one guest, then for two, and so on.
// What has no price is not sold, so a room takes as many guests as there are prices for.
export type Plan = "room" | "breakfast";
export type Prices = Record<Plan, number[]>;
type ForType = { rooms: string[]; prices: Prices };
type Days = { from: string; to: string }; // both days included

export type WebsiteSettings = {
  open: boolean;
  code?: "email" | null; // guests confirm their email before they can book, see codes.ts
  offers?: "ticked" | "unticked" | null; // the box "Send me offers" and how it is at the start, see customers.ts. null: no box
  google?: string | null; // visits to the website are counted in this property of Google Analytics
  types: Record<string, ForType>; // by the id of the room type
  other: (Days & { type: string; change: number })[]; // a night on these days costs so much more, or less
  closed: Days[];
};

type Db = Pick<PoolClient, "query">;
const KEY = "website";
const NOTHING: WebsiteSettings = { open: false, code: null, offers: null, types: {}, other: [], closed: [] };
type Switches = Pick<WebsiteSettings, "open" | "code" | "offers">;
const EMPTY: ForType = { rooms: [], prices: { room: [], breakfast: [] } };

export async function readSettings(db: Db = pool): Promise<WebsiteSettings> {
  const { rows } = await db.query("SELECT value FROM settings WHERE key = $1", [KEY]);
  return rows[0]?.value ?? NOTHING;
}

export const settingsOf = ({ types }: WebsiteSettings, type: string): ForType => types[type] ?? EMPTY;

export function takesOf(settings: WebsiteSettings, { id, takes }: RoomType): number {
  const { room, breakfast } = settingsOf(settings, id).prices;
  return Math.min(takes, Math.max(room.length, breakfast.length));
}

export function priceOn(settings: WebsiteSettings, type: string, plan: Plan, guests: number, night: string): number | null {
  const price = settingsOf(settings, type).prices[plan][guests - 1];
  if (price === undefined) return null;
  const other = settings.other.find((one) => one.type === type && one.from <= night && one.to >= night);
  return price + (other?.change ?? 0);
}

export const isClosed = ({ closed }: WebsiteSettings, from: string, to: string): boolean =>
  nightsOf(from, to).some((night) => closed.some((days) => days.from <= night && days.to >= night));

// ---- Changed by staff

// A night below or above is a slip of the keyboard.
const fits = (price: number) => price >= 500 && price <= 50000;
const LIMITS = "between ₹500 and ₹50,000";

function readPrices(value: any, { name, takes }: RoomType): Prices {
  const read = (plan: Plan): number[] => {
    const prices = list(value?.[plan]).slice(0, takes);
    while (prices.length > 0 && prices[prices.length - 1] === null) prices.pop();
    prices.forEach((price, index) => {
      const what = `the price of ${name} for ${count(index + 1, "guest")}, ${plan === "room" ? "room only" : "with breakfast"}`;
      if (price === null) throw new BadInput(`Please enter ${what}.`);
      if (!Number.isInteger(price) || !fits(price)) throw new BadInput(`Please check ${what}. A night costs ${LIMITS}.`);
      if (index > 0 && price < prices[index - 1]) throw new BadInput(`Please check ${what}. It is lower than for ${count(index, "guest")}.`);
    });
    return prices;
  };
  return { room: read("room"), breakfast: read("breakfast") };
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

export function checkSettings(value: any, roomTypes: RoomType[]): Pick<WebsiteSettings, "types" | "other" | "closed"> {
  const taken = new Set<string>();
  const types: WebsiteSettings["types"] = {};
  for (const type of roomTypes) {
    const { rooms: numbers, prices } = value?.types?.[type.id] ?? {};
    const rooms = list(numbers).map(String);
    for (const room of rooms) {
      if (taken.has(room)) throw new BadInput(`Room ${room} is in the list twice.`);
      taken.add(room);
    }
    types[type.id] = { rooms, prices: readPrices(prices, type) };
  }

  const nameOf = (type: unknown) => roomTypes.find(({ id }) => id === type)?.name;
  const other = list(value.other).map((one) => {
    const name = nameOf(one?.type);
    if (!name) throw new BadInput("Please choose the room type for the other prices.");
    const { room, breakfast } = types[one.type].prices;
    if (!Number.isInteger(one.change) || one.change === 0) throw new BadInput(`Please enter how much more or less ${name} costs on these days, or remove the line.`);
    if (![...room, ...breakfast].every((price) => fits(price + one.change))) throw new BadInput(`Please check the other price for ${name}. A night costs ${LIMITS}.`);
    return { ...readDays(one), type: one.type as string, change: one.change as number };
  });
  for (const [index, one] of other.entries()) {
    const twice = other.slice(index + 1).some((two) => two.type === one.type && two.from <= one.to && two.to >= one.from);
    if (twice) throw new BadInput(`${nameOf(one.type)} has two other prices for the same days.`);
  }
  return { types, other, closed: list(value.closed).map(readDays) };
}

export type ForStaff = WebsiteSettings & {
  saved: string | null; // which version a page shows, see saveSettings
  roomTypes: { id: string; name: string; takes: number }[];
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
    ...NOTHING,
    ...settings,
    other: settings.other.filter(ahead),
    closed: settings.closed.filter(ahead),
    types: Object.fromEntries(types.map(({ id }) => [id, sells(settingsOf(settings, id))])),
    saved: Object.keys(settings.types).length > 0 ? kept[0].saved : null, // with the switch alone nothing is saved yet
    roomTypes: types.map(({ id, name, takes }) => ({ id, name, takes })),
    allRooms,
    links: { website, guests: Math.max(1, ...types.map((type) => takesOf(settings, type))) * limits.rooms, nights: limits.nights, daysAhead: limits.daysAhead },
  };
}

// Pages stay open for hours. One that was opened before somebody else's change can't undo it. The same
// once more is fine: on a bad line it comes twice, or the answer got lost. The switches stay as they are.
export async function saveSettings(value: any): Promise<ForStaff> {
  const settings = checkSettings(value, (await readHouse()).types);
  const chosen = Object.values(settings.types).flatMap(({ rooms }) => rooms);
  const { rows } = await pool.query("SELECT room FROM rooms WHERE active AND room = ANY($1)", [chosen]);
  const missing = chosen.find((room) => !rows.some((row: { room: string }) => row.room === room));
  if (missing) throw new BadInput(`Room ${missing} is not there any more.`);

  const { rowCount } = await pool.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = settings.value || $4::jsonb, modified_at = now()
     WHERE settings.modified_at::text = $3 OR ($3 = '' AND settings.value->'types' = '{}')
       OR jsonb_build_object('types', settings.value->'types', 'other', settings.value->'other', 'closed', settings.value->'closed') = $4::jsonb`,
    [KEY, JSON.stringify({ ...NOTHING, ...settings }), value.saved ?? "", JSON.stringify(settings)]
  );
  if (rowCount === 0) throw new BadInput("Somebody else changed this meanwhile. Please reload the page.");
  return readForStaff();
}

// The switches work at once, also on a page that is open since the morning. Only what is sent changes.
export async function switchWebsite({ open, code, offers }: { [name in keyof Switches]?: unknown }): Promise<ForStaff> {
  const change: Partial<Switches> = {};
  if (typeof open === "boolean") change.open = open;
  if (code === "email" || code === null) change.code = code;
  if (offers === "ticked" || offers === "unticked") change.offers = offers;
  if (Object.keys(change).length === 0) throw new BadInput("Something is missing. Please reload the page.");
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = settings.value || $3::jsonb`,
    [KEY, JSON.stringify({ ...NOTHING, ...change }), JSON.stringify(change)]
  );
  return readForStaff();
}
