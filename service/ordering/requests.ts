// A guest asks the front desk for something.
//
// A request is an order of one service. So it rings at the front desk until somebody answers, moves along when the
// room changes, and is on the bill if it has a price.
import type { PoolClient } from "pg";
import pool from "../../db";
import type { Stay } from "./guest";
import { isDuring, MINUTE } from "./hours";
import { readDishes } from "./menu";
import { ms, place } from "./order";
import { opens, untilWhen } from "./services";

type Db = Pick<PoolClient, "query">;

export type NewRequest = { room: string; key: string; service: string; qty: number; choice: string | null; at: number | null; note: string; expect: number };

export function placeRequest(token: unknown, request: NewRequest) {
  return place(token, request.room, request.key, async (stay, db) => {
    const dish = (await readDishes(db)).find((one) => one.item_id === request.service);
    if (!dish?.service || !dish.available) return { ok: false, reason: "gone" };
    const { many, choices, time, now: orNow, hours } = dish.service;

    // The page asked something else, or showed another price: staff changed it meanwhile.
    const fits =
      (many || request.qty === 1) &&
      (choices.length ? choices.includes(request.choice ?? "") : request.choice === null) &&
      (request.at === null ? !time || orNow : time) &&
      dish.final * request.qty === request.expect;
    if (!fits) return { ok: false, reason: "changed" };

    const now = Date.now();
    if (request.at !== null && request.at < now - MINUTE) return { ok: false, reason: "passed" };
    if (request.at !== null && request.at > untilWhen(stay)) return { ok: false, reason: "after_stay", checkout: ms(stay.checkout) };
    if (hours && !isDuring(hours, request.at ?? now)) return { ok: false, reason: "closed", from: opens(hours, now) };

    // The choice becomes a part of the name, so that every screen, the bill and the emails show it.
    const name = request.choice ? `${dish.name}: ${request.choice}` : dish.name;
    return { lines: [{ dish: { ...dish, name }, qty: request.qty }], applied: null, note: request.note, wanted: request.at };
  });
}

// ---- When the front desk can't do it

// The order is deleted like every rejected one, so that it is on no bill. This keeps why, for the guest.
export const keepRefused = (db: Db, order: { order_id: string; booking_id: string; wanted_at: Date | null }, reason: string) =>
  db.query(
    `INSERT INTO refused_requests (order_id, item_id, booking_id, name, qty, wanted_at, reason)
     SELECT order_id::text, item_id, $2, name, qty, $3, $4 FROM order_details WHERE order_id::text = $1::text
     ON CONFLICT DO NOTHING`,
    [String(order.order_id), order.booking_id, order.wanted_at, reason]
  );

// For a day, and only until the guest asks for the same thing again.
export async function readRefused(stay: Stay) {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (r.item_id) r.*, i.service
     FROM refused_requests r LEFT JOIN items i ON i.item_id = r.item_id
     WHERE r.booking_id = $1 AND r.refused_at > now() - interval '1 day'
       AND NOT EXISTS (
         SELECT 1 FROM orders o JOIN order_details d ON d.order_id::text = o.order_id::text
         WHERE o.booking_id = r.booking_id AND d.item_id = r.item_id AND o.created_at::bigint > extract(epoch FROM r.refused_at) * 1000
       )
     ORDER BY r.item_id, r.refused_at DESC`,
    [stay.booking_id]
  );
  return rows
    .map((row: any) => ({
      id: row.order_id,
      service: row.item_id,
      name: row.name,
      qty: row.qty,
      icon: row.service?.icon ?? null,
      many: row.service?.many ?? false,
      wanted: ms(row.wanted_at),
      reason: row.reason,
      at: ms(row.refused_at) as number,
    }))
    .sort((a: { at: number }, b: { at: number }) => b.at - a.at);
}
