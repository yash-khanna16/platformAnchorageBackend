// Which rooms the website can sell, and for how much.
//
// A website guest has the room alone. So a room is free only if nobody at all is in it, for the
// whole stay.
import type { PoolClient } from "pg";
import pool from "../../db";
import { addDays, arrivals, clock, dayOf, hoursOf, nightsBetween, nightsOf, tonight } from "./days";
import { House, readHouse, RoomType } from "./house";
import { isClosed, Plan, priceOn, readSettings, settingsOf, WebsiteSettings } from "./settings";

type Taken = { checkin: Date; checkout: Date };
export type Stock = { now: number; house: House; settings: WebsiteSettings; rooms: Record<string, { room: string; taken: Taken[] }[]> };

// Every room the website may sell, with all its bookings from now on, whoever made them.
export async function readStock(db: Pick<PoolClient, "query"> = pool, now = Date.now()): Promise<Stock> {
  const house = await readHouse(db);
  const settings = await readSettings(db);
  const { rows } = await db.query(
    `SELECT r.room, b.checkin, b.checkout
     FROM rooms r LEFT JOIN bookings b ON b.room = r.room AND b.checkout > $2 AND b.checkin < b.checkout
     WHERE r.active AND r.room = ANY($1)`,
    [house.types.flatMap(({ id }) => settingsOf(settings, id).rooms), new Date(now)]
  );
  const rooms: Stock["rooms"] = {};
  for (const { id } of house.types) {
    rooms[id] = settingsOf(settings, id)
      .rooms.filter((room) => rows.some((row) => row.room === room))
      .map((room) => ({ room, taken: rows.filter((row) => row.room === room && row.checkin) }));
  }
  return { now, house, settings, rooms };
}

export function freeRooms({ now, house, settings, rooms }: Stock, type: string, from: string, to: string): string[] {
  if (isClosed(settings, from, to)) return [];
  const { checkin, checkout } = hoursOf(from, to, now, house.times);
  return (rooms[type] ?? []).filter(({ taken }) => !taken.some((stay) => stay.checkin < checkout && stay.checkout > checkin)).map(({ room }) => room);
}

// ---- Prices

const percentFor = ({ taxes }: House, price: number) => taxes.find(({ upTo }) => upTo === undefined || price <= upTo)?.percent ?? 0;
const taxOn = (house: House, price: number) => Math.round((price * percentFor(house, price)) / 100);

export type Quote = {
  net: number;
  tax: number;
  total: number;
  each: number | null; // one room for one night, before tax. null if the nights differ
  percent: number | null; // of tax. null if the nights differ
};

const same = (numbers: number[]) => (numbers.every((number) => number === numbers[0]) ? numbers[0] : null);
const sum = (numbers: number[]) => numbers.reduce((total, number) => total + number, 0);

export function addUp(house: House, nights: number[], rooms: number): Quote {
  const net = sum(nights) * rooms;
  const tax = sum(nights.map((price) => taxOn(house, price))) * rooms;
  return { net, tax, total: net + tax, each: same(nights), percent: same(nights.map((price) => percentFor(house, price))) };
}

// The price of one room, night by night. null if one of the nights has none.
export function nightPrices(settings: WebsiteSettings, type: string, plan: Plan, from: string, to: string): Record<string, number> | null {
  const prices: Record<string, number> = {};
  for (const night of nightsOf(from, to)) {
    const price = priceOn(settings, type, plan, night);
    if (price === null) return null;
    prices[night] = price;
  }
  return prices;
}

// ---- What the website shows

export type Stay = { from: string; to: string; guests: number; rooms: number };

const roomsFor = ({ takes }: RoomType, { guests, rooms }: Stay) => Math.max(rooms, Math.ceil(guests / takes));

const onSale = ({ house, settings, rooms }: Stock) =>
  house.types.filter(({ id }) => rooms[id].length > 0 && Object.values(settingsOf(settings, id).prices).some((price) => price !== null));
export const isOpen = (stock: Stock): boolean => stock.settings.open && onSale(stock).length > 0;

function offer(stock: Stock, type: RoomType, stay: Stay) {
  const rooms = roomsFor(type, stay);
  const rate = (plan: Plan) => {
    const prices = nightPrices(stock.settings, type.id, plan, stay.from, stay.to);
    return prices && addUp(stock.house, Object.values(prices), rooms);
  };
  const free = freeRooms(stock, type.id, stay.from, stay.to).length;
  const most = stock.house.limits.rooms;
  // How many are left matters only up to the most a guest can book.
  return { ...type, rooms, free: Math.min(free, most + 1), fits: rooms <= most && rooms <= free, rates: { room: rate("room"), breakfast: rate("breakfast") } };
}

const lastDay = ({ now, house }: Stock) => addDays(dayOf(now), house.limits.daysAhead);

// The first page and the calendar.
export function start(stock: Stock) {
  const { now, house, settings } = stock;
  const { name, phone, email, address, company, website, site, times, limits } = house;
  const types = onSale(stock);
  const first = tonight(now, times);
  const last = lastDay(stock);
  const nights = nightsOf(first, addDays(last, limits.nights));
  return {
    open: isOpen(stock),
    house: { name, phone, email, address, company, website, site, checkIn: clock(times.checkIn), checkOut: clock(times.checkOut) },
    arrivals: arrivals(times),
    limits,
    today: dayOf(now),
    first, // the evening before, as long as it is still night
    last,
    full: nights.filter((night) => !types.some(({ id }) => freeRooms(stock, id, night, addDays(night, 1)).length > 0)),
    types: types.map((type) => {
      const { room, breakfast } = settingsOf(settings, type.id).prices;
      const night = (price: number | null) => (price === null ? null : addUp(house, [price], 1).total);
      // One room for one night. On some of the coming days it may cost something else.
      return { ...type, night: { room: night(room), breakfast: night(breakfast) }, varies: settings.other.some(({ type: id, to }) => id === type.id && to >= first) };
    }),
  };
}

export function search(stock: Stock, stay: Stay) {
  if (!isOpen(stock)) return { open: false, offers: [], near: [] };
  const offers = onSale(stock).map((type) => offer(stock, type, stay));
  return { open: true, offers, near: offers.some(({ fits }) => fits) ? [] : nearest(stock, stay) };
}

// The two free stays of the same length that are closest to the dates the guest asked for.
function nearest(stock: Stock, stay: Stay): { from: string; to: string }[] {
  const types = onSale(stock).filter((type) => roomsFor(type, stay) <= Math.min(stock.house.limits.rooms, stock.rooms[type.id].length));
  const nights = nightsBetween(stay.from, stay.to);
  const found: { from: string; to: string }[] = [];
  for (let away = 1; away <= 60 && types.length > 0; away++) {
    for (const from of [addDays(stay.from, -away), addDays(stay.from, away)]) {
      if (found.length === 2 || from < tonight(stock.now, stock.house.times) || from > lastDay(stock)) continue;
      if (found.some((other) => Math.abs(nightsBetween(other.from, from)) < nights)) continue;
      const to = addDays(from, nights);
      if (types.some((type) => offer(stock, type, { ...stay, from, to }).fits)) found.push({ from, to });
    }
  }
  return found.sort((a, b) => (a.from < b.from ? -1 : 1));
}
