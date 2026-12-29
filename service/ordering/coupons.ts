// Checks a coupon from the staff form before it is saved, and says in plain words what is wrong.
import pool from "../../db";
import { adminCoupon } from "../../types/cos";
import { BadInput } from "./errors";

// A whole number, or null when the field is empty. "₹50" and "1,000" are fine.
function whole(value: unknown, what: string, min: number, max = 1000000): number | null {
  const text = String(value ?? "").replace(/[₹%,\s]/g, "");
  if (text === "") return null;
  const number = Number(text);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new BadInput(max < 1000000 ? `${what} must be a whole number from ${min} to ${max}.` : `${what} must be a whole number${min > 0 ? `, ${min} or more` : ""}.`);
  }
  return number;
}

// The day in India, as YYYY-MM-DD.
export function indiaDay(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const at = new Date(value as string).getTime();
  if (Number.isNaN(at)) throw new BadInput("A date is not right.");
  return new Date(at + 330 * 60 * 1000).toISOString().slice(0, 10);
}

const startOfDay = (day: string | null) => (day ? `${day}T00:00:00+05:30` : null);

export async function checkCoupon(coupon: adminCoupon): Promise<adminCoupon> {
  if (!coupon || typeof coupon !== "object") throw new BadInput("The coupon is missing.");
  const code = String(coupon.code ?? "").trim().toUpperCase();
  if (!code) throw new BadInput("Please enter a code.");
  const { rows } = await pool.query("SELECT 1 FROM coupons WHERE upper(trim(code)) = $1 AND coupon_id IS DISTINCT FROM $2 LIMIT 1", [code, coupon.coupon_id ?? null]);
  if (rows.length > 0) throw new BadInput(`There is already a coupon with the code ${code}.`);

  const type = coupon.coupon_type;
  if (!["free_item", "flat_discount", "percentage_discount"].includes(type)) throw new BadInput("Please choose the type of coupon.");
  const flat = type === "flat_discount" ? whole(coupon.discount_value, "The discount", 1) : null;
  if (type === "flat_discount" && flat === null) throw new BadInput("Please enter the discount.");
  const percent = type === "percentage_discount" ? whole(coupon.percentage_discount, "The percentage", 1, 100) : null;
  if (type === "percentage_discount" && percent === null) throw new BadInput("Please enter the percentage.");
  const free = type === "free_item" ? coupon.free_items ?? [] : [];
  if (type === "free_item" && free.length === 0) throw new BadInput("Please choose the free item.");

  const start = indiaDay(coupon.start_date);
  const end = indiaDay(coupon.end_date);
  if (start && end && end < start) throw new BadInput("The end date is before the start date.");

  const items = (list: { item_id: string; qty: number }[]) => list.map((item) => ({ ...item, qty: whole(item.qty, "The quantity", 1) ?? 1 }));
  return {
    ...coupon,
    code,
    discount_value: flat === null ? null : String(flat),
    percentage_discount: percent,
    max_discount: type === "percentage_discount" ? whole(coupon.max_discount, "The highest discount", 0) || null : null,
    min_order_value: whole(coupon.min_order_value, "The minimum order", 0) || null,
    usage_limit: whole(coupon.usage_limit, "The total limit", 0) || null,
    user_usage_limit: whole(coupon.user_usage_limit, "The limit per guest", 0) || null,
    start_date: startOfDay(start) as string,
    end_date: startOfDay(end) as string,
    free_items: items(free),
    applicable_items: items(coupon.applicable_items ?? []),
    applicable_categories: coupon.applicable_categories ?? [],
    selectedGuests: coupon.selectedGuests ?? [],
  };
}
