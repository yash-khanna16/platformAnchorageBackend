// The cars and trips on the website. What they cost stands in the list of the guest app (Manage Items), so
// that a price is changed in one place. What is switched off there is left out here.
import pool from "../../db";
import { finalPrice } from "../../constants";
import type { House } from "./house";

export type Ride = { icon: string; name: string; note?: string; price: number; pickUp?: string }; // the price is with GST

export async function readCars({ cars = [] }: House): Promise<Ride[]> {
  if (cars.length === 0) return [];
  const { rows } = await pool.query("SELECT item_id, price FROM items WHERE item_id = ANY($1) AND available AND price > 0", [cars.map(({ item }) => item)]);
  return cars.flatMap(({ item, ...car }) => rows.filter((row: any) => row.item_id === item).map(({ price }: any) => ({ ...car, price: finalPrice(price) })));
}
