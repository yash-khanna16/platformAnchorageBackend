// Offers: the coupons staff keep in the portal, applied by themselves.
//
// Food only, one per order, and the one that saves the most wins. Minimum and saving are
// on final prices, which is what the guest sees.
import type { PoolClient } from "pg";
import pool from "../../db";
import { gstWithin } from "../../constants";
import { guestName } from "../../models/guestDetailsSql";
import type { Dish } from "./menu";
import type { Stay } from "./guest";

type Db = Pick<PoolClient, "query">;
type Line = { dish: Dish; qty: number };

export type Offer = {
  coupon_id: string;
  title: string;
  text: string;
  type: "free_item" | "flat_discount" | "percentage_discount";
  amount: number; // rupees or percent
  max: number; // 0 is no limit
  minimum: number;
  free: { item_id: string; qty: number }[];
  groups: string[]; // category ids
  dishes: { item_id: string; qty: number }[];
};

const rupees = (value: unknown) => Number(String(value ?? "").replace(/[₹,\s]/g, "")) || 0;

// The offers this guest can still use. Without a guest: those open to everybody.
// `lock` keeps two orders at the same moment from both taking the last use.
export async function readOffers(stay: Stay | null, db: Db = pool, lock = false): Promise<Offer[]> {
  const { rows: coupons } = await db.query(
    `SELECT * FROM coupons
     WHERE is_active
       AND (start_date IS NULL OR (start_date::timestamptz AT TIME ZONE 'Asia/Kolkata')::date <= (now() AT TIME ZONE 'Asia/Kolkata')::date)
       AND (end_date IS NULL OR (end_date::timestamptz AT TIME ZONE 'Asia/Kolkata')::date >= (now() AT TIME ZONE 'Asia/Kolkata')::date)
     ORDER BY coupon_id ${lock ? "FOR UPDATE" : ""}`
  );
  if (coupons.length === 0) return [];
  const ids = [coupons.map((coupon: any) => coupon.coupon_id)];

  // One after another, because inside an order they share one connection.
  const free = (await db.query("SELECT * FROM coupon_free_item WHERE coupon_id = ANY($1::text[])", ids)).rows;
  const groups = (await db.query("SELECT * FROM coupon_category_restriction WHERE coupon_id = ANY($1::text[]) AND is_allowed::text IS DISTINCT FROM 'false'", ids)).rows; // is_allowed is text in the live database
  const dishes = (await db.query("SELECT * FROM coupon_item_restriction WHERE coupon_id = ANY($1::text[])", ids)).rows;
  const guests = (await db.query("SELECT * FROM coupon_user_restriction WHERE coupon_id = ANY($1::text[])", ids)).rows;

  // A use counts only while its order exists: a rejected order is deleted, and the offer
  // is the guest's again. The same email can belong to several people, so the name counts too.
  const uses = (
    await db.query(
      `SELECT u.coupon_id, count(DISTINCT o.order_id)::int AS total,
         count(DISTINCT o.order_id) FILTER (WHERE s.booking_id = $2 OR (
           lower(trim(s.guest_email)) = lower(trim($3)) AND
           lower(regexp_replace(trim(${guestName("s", "g")}), '\\s+', ' ', 'g')) = lower(regexp_replace(trim($4), '\\s+', ' ', 'g'))
         ))::int AS mine
       FROM coupon_usage u
       JOIN orders o ON o.order_id::text = u.order_id::text
       LEFT JOIN (
         SELECT booking_id, guest_email, guest_name FROM bookings
         UNION ALL SELECT booking_id, guest_email, guest_name FROM logs
       ) s ON s.booking_id = o.booking_id
       LEFT JOIN guests g ON g.email = s.guest_email
       WHERE u.is_redeemed AND u.coupon_id = ANY($1::text[])
       GROUP BY u.coupon_id`,
      [ids[0], stay?.booking_id ?? null, stay?.email ?? null, stay?.name ?? null]
    )
  ).rows;

  const of = (list: any[], coupon: any) => list.filter((row) => row.coupon_id === coupon.coupon_id);
  return coupons
    .filter((coupon: any) => {
      const used = of(uses, coupon)[0] ?? { total: 0, mine: 0 };
      if (coupon.usage_limit && used.total >= Number(coupon.usage_limit)) return false;
      if (stay && coupon.user_usage_limit && used.mine >= Number(coupon.user_usage_limit)) return false;
      const picked = of(guests, coupon);
      const email = stay?.email.trim().toLowerCase();
      return picked.length === 0 || picked.some((row) => row.is_allowed !== false && row.user_email.trim().toLowerCase() === email);
    })
    .map((coupon: any): Offer => ({
      coupon_id: coupon.coupon_id,
      title: coupon.coupon_type_description?.trim() || coupon.code,
      text: coupon.description?.trim() ?? "",
      type: coupon.coupon_type,
      amount: coupon.coupon_type === "percentage_discount" ? Number(coupon.percentage_discount) || 0 : rupees(coupon.discount_value),
      max: Number(coupon.max_discount) || 0,
      minimum: Number(coupon.min_order_value) || 0,
      free: of(free, coupon).map((row) => ({ item_id: row.item_id, qty: Number(row.qty) || 1 })),
      groups: of(groups, coupon).map((row) => row.category_id),
      dishes: of(dishes, coupon).map((row) => ({ item_id: row.item_id, qty: Number(row.qty) || 1 })),
    }));
}

// An offer for a dish that is sold out promises something nobody can have.
const canBeGiven = (offer: Offer, onSale: (id: string) => boolean) =>
  offer.type === "free_item" ? offer.free.some((free) => onSale(free.item_id)) : offer.amount > 0;

// The dishes that bring the free dish of an offer along when just one of them is ordered. `ready` is what can
// be ordered now, and its order is kept. The rules of the cart decide, so the two never say different things.
export function snacksOf(offer: Offer, ready: Dish[]): Dish[] {
  const free = ready.flatMap((dish) => offer.free.filter((one) => one.item_id === dish.item_id).map(({ qty }) => ({ dish, qty })));
  if (offer.type !== "free_item" || free.length === 0) return [];
  return ready.filter((dish) => !free.some((one) => one.dish === dish) && applyOffers([offer], [{ dish, qty: 1 }, ...free], ready, () => true).applied);
}

// A free dish also says what it is and which snacks bring it along, for one tap on both.
export function offersForMenu(offers: Offer[], dishes: Dish[], ready: Dish[]) {
  const onSale = (id: string) => dishes.some((dish) => dish.item_id === id && dish.available);
  return offers
    .filter((offer) => canBeGiven(offer, onSale))
    .map((offer) => ({
      id: offer.coupon_id,
      title: offer.title,
      text: offer.text,
      ...(offer.type === "free_item" && {
        free: offer.free.filter((one) => onSale(one.item_id)).map(({ item_id, qty }) => ({ id: item_id, qty })),
        snacks: snacksOf(offer, ready).map((dish) => dish.item_id),
      }),
    }));
}

export type OfferLine = {
  id: string;
  title: string;
  text: string;
  state: "applied" | "other" | "add_more" | "add_free" | "not_yet";
  add?: { id: string; name: string; qty: number }; // for the button "Add free"
};

export type Applied = {
  coupon_id: string;
  title: string;
  saving: number;
  discount: number;
  free: { id: string; qty: number }[]; // the dishes that cost nothing
};

// `onSale` says if a free dish can be added right now.
export function applyOffers(offers: Offer[], lines: Line[], dishes: Dish[], onSale: (id: string) => boolean): { applied: Applied | null; lines: OfferLine[] } {
  const usable = offers.filter((offer) => canBeGiven(offer, onSale));

  const looked = usable.map((offer) => {
    const freeQty = (line: Line) => Math.min(line.qty, offer.type === "free_item" ? offer.free.find((f) => f.item_id === line.dish.item_id)?.qty ?? 0 : 0);
    const isFreeDish = (line: Line) => freeQty(line) > 0;
    const paid = lines.reduce((sum, line) => sum + line.dish.final * (line.qty - freeQty(line)), 0);
    // The free dish itself never opens the offer.
    const counted = lines.filter((line) => !isFreeDish(line));
    const matches =
      offer.groups.length + offer.dishes.length === 0
        ? counted.length > 0
        : counted.some((line) => offer.groups.includes(line.dish.category_id)) ||
          offer.dishes.some((rule) => counted.some((line) => line.dish.item_id === rule.item_id && line.qty >= rule.qty));

    let saving = 0;
    if (offer.type === "free_item") saving = lines.reduce((sum, line) => sum + line.dish.final * freeQty(line), 0);
    if (offer.type === "flat_discount") saving = Math.min(Math.round(offer.amount), paid);
    if (offer.type === "percentage_discount") saving = Math.round((paid * Math.min(offer.amount, 100)) / 100);
    if (offer.type === "percentage_discount" && offer.max) saving = Math.min(saving, Math.round(offer.max));

    const short = Math.max(0, offer.minimum - paid);
    const missing = offer.type === "free_item" && saving === 0 ? offer.free.find((free) => onSale(free.item_id)) : undefined;
    return { offer, saving, short, matches, missing, counts: short === 0 && matches && saving > 0 };
  });

  const best = looked.filter((one) => one.counts).sort((a, b) => b.saving - a.saving)[0];

  let applied: Applied | null = null;
  if (best) {
    // Orders keep the discount without its GST. A free dish takes off its own price before GST.
    const gst =
      best.offer.type === "free_item"
        ? lines.reduce((sum, line) => {
            const free = best.offer.free.find((f) => f.item_id === line.dish.item_id);
            return sum + (free ? (line.dish.final - line.dish.price) * Math.min(line.qty, free.qty) : 0);
          }, 0)
        : gstWithin(best.saving);
    const free =
      best.offer.type === "free_item"
        ? best.offer.free.flatMap(({ item_id, qty }) => {
            const line = lines.find((l) => l.dish.item_id === item_id);
            return line ? [{ id: item_id, qty: Math.min(line.qty, qty) }] : [];
          })
        : [];
    applied = { coupon_id: best.offer.coupon_id, title: best.offer.title, saving: best.saving, discount: best.saving - gst, free };
  }

  return {
    applied,
    lines: looked.map((one): OfferLine => {
      const base = { id: one.offer.coupon_id, title: one.offer.title, text: one.offer.text };
      if (one === best) return { ...base, state: "applied" };
      if (one.short > 0) return { ...base, state: "add_more", text: [one.offer.text.replace(/\.$/, ""), `Add ₹${one.short} more`].filter(Boolean).join(". ") };
      if (best) return { ...base, state: "other", text: "One offer per order. Yours for next time" };
      if (one.matches && one.missing) {
        const dish = dishes.find((d) => d.item_id === one.missing!.item_id)!;
        return { ...base, state: "add_free", add: { id: dish.item_id, name: dish.name, qty: one.missing.qty } };
      }
      return { ...base, state: "not_yet" };
    }),
  };
}
