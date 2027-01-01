// The dishes a guest can buy, and the services a guest can ask for.
import type { PoolClient } from "pg";
import pool from "../../db";
import { finalPrice, getMealItemIds, isService } from "../../constants";
import { mealOn } from "../meals/times";
import { clock, Now, readClock } from "./hours";
import { getOrderingSettings } from "./settings";
import { Offer, offersForMenu, readOffers, snacksOf } from "./offers";
import { NEW_SERVICE, Service, servicesForMenu } from "./services";
import { firstName, readStay, Stay } from "./guest";
import { weatherNow } from "./weather";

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
  service: Service | null; // what the guest is asked, null for a dish
};

type Db = Pick<PoolClient, "query">;

// Everything with a price and every service, some of which are free. Also what is switched off. Included meals
// are never sold here.
export async function readDishes(db: Db = pool): Promise<Dish[]> {
  const { rows } = await db.query(
    `SELECT i.*, c.category, c.sequence
     FROM items i JOIN category c ON c.category_id = i.category_id
     ORDER BY c.sequence, i.name`
  );
  const meals = getMealItemIds();
  return rows
    .filter((row: any) => (Number(row.price) > 0 || isService(row)) && !meals.includes(row.item_id))
    .map((row: any) => ({
      ...row,
      price: Number(row.price),
      final: finalPrice(row.price),
      time_to_prepare: Number(row.time_to_prepare) || 0,
      kind: isService(row) ? "essentials" : "food",
      service: isService(row) ? row.service ?? NEW_SERVICE : null,
    }));
}

// The dishes that were ordered before, the most ordered first. By id, so a new name does not reset it.
async function readRanking(dishes: Dish[]): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT item_id FROM order_details WHERE item_id = ANY($1::text[])
     GROUP BY item_id ORDER BY count(*) DESC, item_id`,
    [dishes.map((dish) => dish.item_id)]
  );
  return rows.map((row: any) => row.item_id);
}

const POPULAR = 6; // so many of them count as popular

// What can be ordered now, the most ordered first.
function readyNow(dishes: Dish[], now: Now, ranking: string[]): Dish[] {
  const place = ({ item_id }: Dish) => (ranking.includes(item_id) ? ranking.indexOf(item_id) : ranking.length);
  return dishes
    .filter((dish) => dish.kind === "food" && dish.available && now.canOrder(dish.day_and_night))
    .sort((a, b) => place(a) - place(b));
}

export const fromLabel = (now: Now, dayAndNight: boolean): string | null => {
  const at = now.nextTime(dayAndNight);
  return at === null ? null : clock(at);
};

export type Treat = { offer: Offer; free: Dish; snacks: Dish[] };

// The free dish this guest can still have, and the snacks that bring it along now, the most ordered first.
export async function readTreat(stay: Stay, at = Date.now()): Promise<Treat | null> {
  const [settings, dishes, offers] = await Promise.all([getOrderingSettings(), readDishes(), readOffers(stay)]);
  const ready = readyNow(dishes, readClock(settings, at), await readRanking(dishes));
  const treats = offers.flatMap((offer): Treat[] => {
    const free = offer.type === "free_item" && dishes.find((dish) => dish.available && offer.free.some((one) => one.item_id === dish.item_id));
    return free ? [{ offer, free, snacks: snacksOf(offer, ready) }] : [];
  });
  return treats.find((treat) => treat.snacks.length > 0) ?? treats[0] ?? null;
}

// For the button below the green page at the buffet. Null when the free dish is used up, or when it can't
// be ordered right now.
export async function readFreeOffer(booking_id: string, room: string): Promise<string | null> {
  const stay = await readStay(booking_id, room);
  const treat = stay && (await readTreat(stay));
  return treat?.snacks.length ? treat.offer.title : null;
}

export async function readMenu(stay: Stay | null) {
  const [settings, all] = await Promise.all([getOrderingSettings(), readDishes()]);
  const now = readClock(settings);
  const onSale = all.filter((dish) => dish.available);
  const food = onSale.filter((dish) => dish.kind === "food");
  const [ranking, offers] = await Promise.all([readRanking(food), readOffers(stay)]);
  const popular = ranking.slice(0, POPULAR);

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
    services: servicesForMenu(all, stay),
    essentials: onSale.filter((dish) => dish.service && dish.price > 0).map(card), // for pages from before the services
    offers: offersForMenu(offers, all, readyNow(food, now, ranking)),
    buffets: settings.buffets.filter((buffet) => buffet.days !== "off"),
    ...weatherNow(settings),
  };
}
