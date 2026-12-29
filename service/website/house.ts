// The facts about this guesthouse. They are in the database and not in the code, so that another
// guesthouse can run the same software: see migrations/2026-12-29_this_guesthouse.sql.
import type { PoolClient } from "pg";
import pool from "../../db";
import type { Times } from "./days";

export type RoomType = {
  id: string;
  name: string; // "Standard"
  facts: string; // "Double bed, seating"
  takes: number; // guests
  photos: string[];
};

// What the website says about this guesthouse. A part that is missing is left out there. Photos are
// names of files in the website's folder house/photos.
export type Site = {
  title?: string; // for Google, with what the house is and where
  headline: string;
  line: string; // under the headline
  about: string; // for Google and for the link in a chat
  cover: Photo;
  has: [icon: string, text: string][];
  meals?: Photo & { title: string; times: [meal: string, time: string][] };
  where?: Photo & { near: [place: string, distance: string][]; map: string };
  companies?: Photo;
  rules: string[]; // {checkIn} and {checkOut} stand for the times
  software?: boolean; // only the maker of this software has a page about it
};
type Photo = { photo: string; alt: string };

export type House = {
  name: string;
  sender: string; // short, as the sender of emails
  phone: string;
  email?: string; // for guests, on the contact page
  address: string;
  company?: { name: string; gstin?: string }; // the registered business behind it
  website: string;
  logo: string;
  site: Site;
  times: Times;
  types: RoomType[];
  taxes: { upTo?: number; percent: number }[]; // by the price of a night, the last one without a limit
  limits: { rooms: number; nights: number; daysAhead: number; openBookings: number };
};

export async function readHouse(db: Pick<PoolClient, "query"> = pool): Promise<House> {
  const { rows } = await db.query("SELECT value FROM settings WHERE key = 'house'");
  if (!rows[0]) throw new Error("The facts about this guesthouse are missing. Run migrations/2026-12-29_this_guesthouse.sql.");
  return rows[0].value;
}
