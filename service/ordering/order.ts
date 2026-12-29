// The cart and the order. The server prices everything; the app only shows the answer.
import { v4 as uuidv4 } from "uuid";
import type { PoolClient } from "pg";
import pool, { withTransaction } from "../../db";
import { finalPrice, gstOn } from "../../constants";
import { insertCouponUsageFreeItemsQuery, putCouponUsageQuery } from "../../models/cosqueries";
import { fetchMovementByBookingIdModel } from "../../models/movementmodel";
import { tellStaffOrdersChanged } from "../../socket";
import { BadInput } from "./errors";
import { clock, readClock } from "./hours";
import { currentStay, firstName, guestFromToken, readStay, Stay } from "./guest";
import { noteRating } from "./lowratings";
import { sendOrderEmail } from "./mail";
import { Dish, Kind, readDishes } from "./menu";
import { Applied, applyOffers, readOffers } from "./offers";
import { getOrderingSettings } from "./settings";

type Db = Pick<PoolClient, "query">;
export type Wanted = { id: string; qty: number };
type Line = { dish: Dish; qty: number };

export function checkItems(value: unknown): Wanted[] {
  if (!Array.isArray(value) || value.length > 60) throw new BadInput("The items are missing.");
  const wanted = new Map<string, number>();
  value.forEach((item) => {
    const qty = item?.qty;
    if (typeof item?.id !== "string" || !item.id || !Number.isInteger(qty) || qty < 1) throw new BadInput("An item is not right.");
    wanted.set(item.id, (wanted.get(item.id) ?? 0) + qty);
  });
  return [...wanted].map(([id, qty]) => {
    if (qty > 20) throw new BadInput("You can order up to 20 of one item.");
    return { id, qty };
  });
}

export function checkKind(value: unknown): Kind {
  if (value !== "food" && value !== "essentials") throw new BadInput("The kind of order is missing.");
  return value;
}

async function price(stay: Stay | null, kind: Kind, wanted: Wanted[], db: Db = pool, lock = false) {
  const settings = await getOrderingSettings(db);
  const now = readClock(settings);
  // The offers come first: when they are locked, a second order waits here, before it reads prices.
  const offers = kind === "food" ? await readOffers(stay, db, lock) : [];
  const dishes = await readDishes(db);

  // During a buffet or when ordering is off the cart stays as it is, and says from when it can be ordered.
  const closed = kind === "food" && (now.phase === "buffet" || now.phase === "stopped");
  const lines: Line[] = [];
  const out: { id: string; name: string | null; reason: "sold_out" | "later"; from: string | null }[] = [];
  wanted.forEach(({ id, qty }) => {
    const dish = dishes.find((d) => d.item_id === id && d.kind === kind);
    if (!dish) out.push({ id, name: null, reason: "sold_out", from: null });
    else if (closed) lines.push({ dish, qty });
    else if (!dish.available) out.push({ id, name: dish.name, reason: "sold_out", from: null });
    else if (kind === "food" && !now.canOrder(dish.day_and_night)) {
      const at = now.nextTime(dish.day_and_night);
      out.push({ id, name: dish.name, reason: "later", from: at === null ? null : clock(at) });
    } else lines.push({ dish, qty });
  });

  const canAdd = (id: string) => dishes.some((d) => d.item_id === id && d.available && (closed || now.canOrder(d.day_and_night)));
  const { applied, lines: offerLines } = applyOffers(offers, lines, dishes, canAdd);

  // The whole cart can be ordered when its last dish can.
  const times = lines.map((line) => now.nextTime(line.dish.day_and_night));
  const from = closed && times.length > 0 && !times.includes(null) ? clock(Math.max(...(times as number[]))) : null;

  const sum = lines.reduce((total, line) => total + line.dish.final * line.qty, 0);
  const cart = {
    kind,
    phase: kind === "food" ? now.phase : ("open" as const),
    line: kind === "food" ? now.line : null,
    buffet: kind === "food" ? now.buffet : null,
    canOrder: !closed && lines.length > 0,
    from,
    lines: lines.map(({ dish, qty }) => ({
      id: dish.item_id,
      name: dish.name,
      veg: dish.type === "veg",
      price: dish.final,
      qty,
      total: dish.final * qty,
    })),
    out,
    offers: offerLines,
    offer: applied ? { id: applied.coupon_id, title: applied.title, free: applied.free } : null,
    sum,
    saving: applied?.saving ?? 0,
    total: sum - (applied?.saving ?? 0),
    minutes: kind === "food" ? Math.max(0, ...lines.map((line) => line.dish.time_to_prepare)) : null,
  };
  return { cart, lines, applied };
}

export async function readCart(token: unknown, room: string, kind: Kind, wanted: Wanted[]) {
  const stay = await currentStay(token, room);
  return { confirmed: stay !== null, ...(await price(stay, kind, wanted)).cart };
}

// ---- Placing

export type NewOrder = { room: string; kind: Kind; items: Wanted[]; key: string; note: string; expect: number };

async function saveOrder(db: Db, stay: Stay, order: NewOrder, order_key: string, lines: Line[], applied: Applied | null): Promise<string> {
  const gst = lines.reduce((sum, { dish, qty }) => sum + gstOn(dish.price) * qty, 0) - (applied ? applied.saving - applied.discount : 0);
  const { rows } = await db.query(
    `INSERT INTO orders (booking_id, room, remarks, created_at, status, discount, delay, platform_fee, gst, platform_fee_gst, order_key)
     VALUES ($1, $2, $3, $4, 'Placed', $5, 0, 0, $6, 0, $7) RETURNING order_id`,
    [stay.booking_id, stay.room, order.note, Date.now().toString(), applied?.discount ?? 0, gst, order_key]
  );
  const order_id = rows[0].order_id;

  // A copy of every dish, so an old order never changes when the menu does.
  for (const { dish, qty } of lines) {
    await db.query(
      `INSERT INTO order_details (order_id, item_id, qty, name, description, price, type, category, available, time_to_prepare, base_price)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [order_id, dish.item_id, qty, dish.name, dish.description, dish.price, dish.type, dish.category, dish.available, dish.time_to_prepare, dish.base_price]
    );
  }
  if (applied) {
    const usage_id = uuidv4();
    const at = new Date().toISOString();
    await db.query(putCouponUsageQuery, [usage_id, applied.coupon_id, stay.email, order_id, true, at]);
    await db.query(insertCouponUsageFreeItemsQuery, [usage_id, applied.coupon_id, at]);
  }
  return String(order_id);
}

export async function placeOrder(token: unknown, order: NewOrder) {
  const booking_id = guestFromToken(token);
  if (!booking_id) return { ok: false, reason: "confirm" };
  const order_key = `${booking_id}:${order.key}`;

  const result = await withTransaction(async (db) => {
    const stay = await readStay(booking_id, order.room, db, true);
    if (!stay) return { ok: false as const, reason: "confirm" };

    // Sent twice, for example after a lost connection: the first one stands.
    const first = await db.query("SELECT order_id FROM orders WHERE order_key = $1", [order_key]);
    if (first.rows[0]) return { ok: true as const, order: String(first.rows[0].order_id), again: true };

    const { cart: priced, lines, applied } = await price(stay, order.kind, order.items, db, true);
    const cart = { confirmed: true, ...priced }; // or the app would ask who they are once more
    // Never charge anything but what the button said.
    if (cart.phase === "buffet" || cart.phase === "stopped") return { ok: false as const, reason: "closed", cart };
    if (!cart.canOrder || cart.out.length > 0 || cart.total !== order.expect) return { ok: false as const, reason: "changed", cart };

    const id = await saveOrder(db, stay, order, order_key, lines, applied);
    return { ok: true as const, order: id, again: false };
  });

  if (result.ok && !result.again) {
    tellStaffOrdersChanged();
    sendOrderEmail(result.order).catch((error) => console.error(`Order ${result.order} is saved, but its email failed:`, error));
  }
  return result.ok ? { ok: true, order: result.order } : result;
}

// ---- After the order

const ms = (value: Date | null) => (value ? new Date(value).getTime() : null);

export async function readOrders(stay: Stay) {
  const { rows } = await pool.query(
    `SELECT o.*, d.item_id, d.name, d.qty, d.price, d.type, d.category, d.time_to_prepare,
       (SELECT max(u.coupon_type_description) FROM coupon_usage u WHERE u.order_id::text = o.order_id::text) AS offer
     FROM orders o JOIN order_details d ON d.order_id::text = o.order_id::text
     WHERE o.booking_id = $1`,
    [stay.booking_id]
  );
  const byOrder = new Map<string, any[]>();
  rows.forEach((row: any) => byOrder.set(String(row.order_id), [...(byOrder.get(String(row.order_id)) ?? []), row]));

  return [...byOrder.entries()]
    .map(([id, items]) => {
      const order = items[0];
      const placed = Number(order.created_at);
      const kind: Kind = items.every((item) => item.category?.trim().toLowerCase() === "essentials") ? "essentials" : "food";
      const minutes = Math.max(0, ...items.map((item) => Number(item.time_to_prepare) || 0));
      const fee = (Number(order.platform_fee) || 0) + (Number(order.platform_fee_gst) || 0);
      const beforeGst = items.reduce((total, item) => total + Number(item.price) * item.qty, 0);
      const sum = items.reduce((total, item) => total + finalPrice(item.price) * item.qty, 0);
      const discount = Number(order.discount) || 0;
      const total = beforeGst - discount + (Number(order.gst) || 0) + fee;
      return {
        id,
        kind,
        status: order.status,
        steps: { placed, accepted: ms(order.accepted_at), delivered: ms(order.delivered_at) },
        ready: kind === "food" ? placed + (minutes + (Number(order.delay) || 0)) * 60 * 1000 : null,
        items: items.map((item) => ({ id: item.item_id, name: item.name, qty: item.qty, price: finalPrice(item.price), veg: item.type === "veg" })),
        note: order.remarks ?? "",
        sum,
        saving: discount > 0 ? Math.max(0, sum + fee - total) : 0,
        offer: discount > 0 ? order.offer : null,
        fee, // only on orders from before the platform fee was dropped
        total,
        stars: Number(order.rating) > 0 ? Number(order.rating) : null,
      };
    })
    .sort((a, b) => b.steps.placed - a.steps.placed);
}

export async function rateOrder(stay: Stay, order_id: string, stars: number) {
  const { rowCount } = await pool.query(
    "UPDATE orders SET rating = $1 WHERE order_id::text = $2 AND booking_id = $3 AND status::text = 'Delivered'",
    [stars, order_id, stay.booking_id]
  );
  if (rowCount !== 1) return { ok: false, reason: "not_delivered" };
  await noteRating({ kind: "order", id: order_id });
  return { ok: true };
}

export async function readMyStay(stay: Stay) {
  const cars = new Map<string, any>();
  (await fetchMovementByBookingIdModel(stay.booking_id)).forEach((car: any) => cars.set(car.movement_id, car));
  return {
    name: firstName(stay.name),
    room: stay.room,
    checkin: ms(stay.checkin),
    checkout: ms(stay.checkout),
    cars: [...cars.values()]
      .map((car) => ({ at: ms(car.pickup_time) as number, from: car.pickup_location, to: car.drop_location }))
      .filter((car) => car.at > Date.now())
      .sort((a, b) => a.at - b.at),
  };
}
