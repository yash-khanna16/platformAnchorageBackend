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

export type House = {
  name: string;
  sender: string; // short, as the sender of emails
  phone: string;
  address: string;
  website: string;
  logo: string;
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
