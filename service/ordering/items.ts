// Changes of a dish or a service on Manage Items.
import { v4 as uuidv4 } from "uuid";
import { withTransaction } from "../../db";
import { BadInput } from "./errors";
import { checkService, NEW_SERVICE } from "./services";

const whole = (what: string) => (value: unknown) => {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 1_000_000) throw new BadInput(`${what} has to be a whole number.`);
};
const words = (what: string) => (value: unknown) => {
  if (typeof value !== "string" || !value.trim()) throw new BadInput(`${what} is missing.`);
};
const FIELDS: Record<string, (value: unknown) => void> = {
  name: words("The name"),
  price: whole("The price"),
  base_price: whole("The base price"),
  time_to_prepare: whole("The time to prepare"),
  type: words("The type"),
  category: words("The category"),
  description: (value) => {
    if (typeof value !== "string") throw new BadInput("The description is missing."); // it can be empty
  },
  available: (value) => {
    if (typeof value !== "boolean") throw new BadInput("The switch is missing.");
  },
  service: checkService,
};

// The database keeps the settings of a service in an order of its own.
const plain = (field: string, value: any) => (field === "service" ? JSON.stringify(value ? checkService(value) : NEW_SERVICE) : value);

// Changes single fields, so that a page with an older list never puts back a price that somebody
// changed meanwhile:
//   { item_id, was: { price: 47 }, now: { price: 50 } }
// `was` is what the page showed before. If somebody else changed the same field, nothing is saved and
// `clash` is true. The same change can safely arrive twice.
export async function changeItem(change: any): Promise<{ item: any; clash: boolean }> {
  const { item_id, was, now } = change ?? {};
  if (typeof item_id !== "string" || !was || !now || typeof was !== "object" || typeof now !== "object") throw new BadInput("The change is missing.");
  const fields = Object.keys(now);
  if (fields.length === 0 || !fields.every((field) => Object.prototype.hasOwnProperty.call(FIELDS, field))) throw new BadInput("This can't be changed.");
  fields.forEach((field) => FIELDS[field](now[field]));

  return withTransaction(async (db) => {
    const read = async () =>
      (await db.query("SELECT i.*, c.category, c.sequence FROM items i JOIN category c ON c.category_id = i.category_id WHERE i.item_id = $1 FOR UPDATE OF i", [item_id])).rows[0];
    const item = await read();
    if (!item) throw new BadInput("This item is not there any more. Please reload the page.");
    const differs = (field: string, other: any) => plain(field, item[field]) !== plain(field, other[field]);
    if (fields.some((field) => differs(field, was) && differs(field, now))) return { item, clash: true };

    // A new name makes a new group, at the end of the list.
    let { category_id } = item;
    if (fields.includes("category") && now.category !== item.category) {
      const known = await db.query("SELECT category_id FROM category WHERE category = $1", [now.category]);
      category_id = known.rows[0]?.category_id ?? uuidv4();
      if (!known.rows[0]) {
        await db.query("INSERT INTO category (category_id, category, sequence) SELECT $1, $2, COALESCE(max(sequence), 0) + 1 FROM category", [category_id, now.category]);
      }
    }
    const next = { ...item, ...now };
    await db.query(
      `UPDATE items SET name = $2, description = $3, price = $4, type = $5, category_id = $6, available = $7, time_to_prepare = $8, base_price = $9, service = $10
       WHERE item_id = $1`,
      [item_id, next.name, next.description, next.price, next.type, category_id, next.available, next.time_to_prepare, next.base_price, next.service && plain("service", next.service)]
    );
    return { item: await read(), clash: false };
  });
}
