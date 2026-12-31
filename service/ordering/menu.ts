// The dishes and essentials a guest can buy.
import type { PoolClient } from "pg";
import pool from "../../db";
import { finalPrice, getMealItemIds } from "../../constants";
import { mealOn } from "../meals/times";
import { clock, Now, readClock } from "./hours";
import { getOrderingSettings } from "./settings";
import { offersForMenu, readOffers } from "./offers";
import { firstName, readStay, Stay } from "./guest";

export type Kind = "food" | "essentials";
export type Dish = {
  item_id: string;
  name: string;
  description: string | null;
  price: number; // before GST, as in Manage Items
  final: number; // what the guest pays
  type: string;
  category_id: string;
  category: string;
  sequence: number;
  available: boolean;
  time_to_prepare: number;
  base_price: number | null;
  day_and_night: boolean;
  kind: Kind;
};

type Db = Pick<PoolClient, "query">;

// Everything with a price, also what is switched off. Included meals are never sold here.
export async function readDishes(db: Db = pool): Promise<Dish[]> {
  const { rows } = await db.query(
    `SELECT i.*, c.category, c.sequence
     FROM items i JOIN category c ON c.category_id = i.category_id
     ORDER BY c.sequence, i.name`
  );
  const meals = getMealItemIds();
  return rows
    .filter((row: any) => Number(row.price) > 0 && !meals.includes(row.item_id))
    .map((row: any) => ({
      ...row,
      price: Number(row.price),
      final: finalPrice(row.price),
      time_to_prepare: Number(row.time_to_prepare) || 0,
      kind: row.category.trim().toLowerCase() === "essentials" ? "essentials" : "food",
    }));
}

// The most ordered dishes, best first. By id, so a new name does not reset it.
async function readPopular(dishes: Dish[]): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT item_id FROM order_details WHERE item_id = ANY($1::text[])
     GROUP BY item_id ORDER BY count(*) DESC, item_id LIMIT 6`,
    [dishes.map((dish) => dish.item_id)]
  );
  return rows.map((row: any) => row.item_id);
}

export const fromLabel = (now: Now, dayAndNight: boolean): string | null => {
  const at = now.nextTime(dayAndNight);
  return at === null ? null : clock(at);
};

// The free dish this guest can still have, for the button below the green page at the buffet. Null when
// it is used up, or when it can't be ordered right now.
export async function readFreeOffer(booking_id: string, room: string): Promise<string | null> {
  const [settings, dishes, stay] = await Promise.all([getOrderingSettings(), readDishes(), readStay(booking_id, room)]);
  const now = readClock(settings);
  const ready = dishes.filter((dish) => dish.kind === "food" && dish.available && now.canOrder(dish.day_and_night));
  if (!stay || ready.length === 0) return null;

  const offer = (await readOffers(stay)).find(({ type, free, groups, dishes: rules }) => {
    const isFree = (dish: Dish) => free.some((one) => one.item_id === dish.item_id);
    const opens = (dish: Dish) =>
      groups.length + rules.length === 0 || groups.includes(dish.category_id) || rules.some((one) => one.item_id === dish.item_id);
    return type === "free_item" && ready.some(isFree) && ready.some((dish) => !isFree(dish) && opens(dish));
  });
  return offer?.title ?? null;
}

export async function readMenu(stay: Stay | null) {
  const [settings, all] = await Promise.all([getOrderingSettings(), readDishes()]);
  const now = readClock(settings);
  const onSale = all.filter((dish) => dish.available);
  const food = onSale.filter((dish) => dish.kind === "food");
  const [popular, offers] = await Promise.all([readPopular(food), offersForMenu(stay, all)]);

  // base_price is what a dish costs to make. It never goes to a guest.
  const card = (dish: Dish) => ({
    id: dish.item_id,
    name: dish.name,
    text: dish.description?.trim() ?? "",
    price: dish.final, // what the guest pays
    menuPrice: dish.price, // what the menu shows, before GST
    veg: dish.type === "veg",
    group: dish.category,
    minutes: dish.time_to_prepare,
  });

  return {
    phase: now.phase,
    line: now.line,
    buffet: now.buffet,
    meal: now.buffet && mealOn(settings.buffets), // the one guests can mark on their phone at this buffet
    until: now.until,
    name: stay ? firstName(stay.name) : null,
    dishes: food.map((dish) => ({
      ...card(dish),
      popular: popular.indexOf(dish.item_id) + 1, // 1 is the most ordered, 0 is not popular
      orderable: now.canOrder(dish.day_and_night),
      from: now.canOrder(dish.day_and_night) ? null : fromLabel(now, dish.day_and_night),
    })),
    essentials: onSale.filter((dish) => dish.kind === "essentials").map(card),
    offers,
    buffets: settings.buffets.filter((buffet) => buffet.days !== "off"),
    snow: settings.snow,
  };
}
