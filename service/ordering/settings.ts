// What staff can change about ordering without a release: the switch, the kitchen's hours,
// the buffets, and if food is sold during them. All times are India time. The weather is for
// the look of the guest app and the staff app alike.
import type { PoolClient } from "pg";
import pool from "../../db";
import { BadInput } from "./errors";
import { Weather, WEATHERS } from "./weather";

export const BUFFET_DAYS = ["every day", "weekdays", "weekends", "off"] as const;
export type BuffetDays = (typeof BUFFET_DAYS)[number];
export type Hours = { from: string; to: string };
export type Buffet = Hours & { name: string; days: BuffetDays };
export type OrderingSettings = { open: boolean; kitchen: Hours; buffets: Buffet[]; during_buffets: boolean; snow: boolean; weather: Weather };

export const DEFAULT_SETTINGS: OrderingSettings = {
  open: true,
  kitchen: { from: "12:00", to: "20:00" },
  buffets: [
    { name: "Breakfast", from: "07:00", to: "10:00", days: "every day" },
    { name: "Lunch", from: "13:00", to: "15:00", days: "every day" },
    { name: "Dinner", from: "19:00", to: "22:00", days: "every day" },
  ],
  during_buffets: false,
  snow: true,
  weather: "month",
};

export const isTime = (value: unknown): value is string => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

function readHours(value: any, what: string): Hours {
  if (!isTime(value?.from) || !isTime(value?.to)) throw new BadInput(`Please fill in both times for ${what}.`);
  if (value.from === value.to) throw new BadInput(`The two times for ${what} are the same.`);
  return { from: value.from, to: value.to };
}

export function checkSettings(value: any): OrderingSettings {
  if (typeof value?.open !== "boolean") throw new BadInput("Please say if ordering is on or off.");
  if (!Array.isArray(value.buffets) || value.buffets.length > 10) throw new BadInput("The list of buffets is missing.");
  const buffets = value.buffets.map((buffet: any): Buffet => {
    const name = typeof buffet?.name === "string" ? buffet.name.trim().slice(0, 30) : "";
    if (!name) throw new BadInput("Please give every buffet a name.");
    if (!BUFFET_DAYS.includes(buffet.days)) throw new BadInput(`Please choose the days for ${name}.`);
    return { name, ...readHours(buffet, name), days: buffet.days };
  });
  // Missing in settings that were saved before this choice existed: then nothing is sold during a buffet.
  const during_buffets = value.during_buffets ?? false;
  if (typeof during_buffets !== "boolean") throw new BadInput("Please say if food is sold during a buffet.");
  // Missing in the same way before December 2026 was over: on until somebody switches it off.
  const snow = value.snow ?? true;
  if (typeof snow !== "boolean") throw new BadInput("Please say if the weather is on or off.");
  const weather = value.weather ?? "month";
  if (!WEATHERS.includes(weather)) throw new BadInput("Please choose a weather.");
  return { open: value.open, kitchen: readHours(value.kitchen, "the kitchen"), buffets, during_buffets, snow, weather };
}

export async function getOrderingSettings(db: Pick<PoolClient, "query"> = pool): Promise<OrderingSettings> {
  const { rows } = await db.query("SELECT value FROM settings WHERE key = 'ordering'");
  return rows[0] ? checkSettings(rows[0].value) : DEFAULT_SETTINGS;
}

type Db = Pick<PoolClient, "query">;

async function write(value: unknown, db: Db): Promise<OrderingSettings> {
  const settings = checkSettings(value);
  // "7 pm to 10 am" is a slip, and it would stop all orders through the night. Until midnight is fine.
  const slip = settings.buffets.find((one) => one.days !== "off" && one.to < one.from && one.to !== "00:00");
  if (slip) throw new BadInput(`${slip.name} ends before it starts. Please check am and pm.`);
  await db.query(
    `INSERT INTO settings (key, value) VALUES ('ordering', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, modified_at = now()`,
    [JSON.stringify(settings)]
  );
  return settings;
}

// Everything at once. Only for staff pages that were open before changeOrderingSettings existed.
export const saveOrderingSettings = (value: unknown) => write(value, pool);

// Changes single fields of one part, so that two people on the page never undo each other's work:
//   { part: "switches" | "kitchen" | "buffet", name (of the buffet), was: { to: "15:00" }, now: { to: "15:30" } }
// `was` is what the screen showed before. If somebody else changed the same field meanwhile, nothing
// is saved and `clash` is true. The same change can safely arrive twice.
export async function changeOrderingSettings(change: any): Promise<{ settings: OrderingSettings; clash: boolean }> {
  const { part, name, was, now } = change ?? {};
  if (!was || !now || typeof was !== "object" || typeof now !== "object") throw new BadInput("The change is missing.");
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // There is no row before the first change, and only a row can be locked.
    await db.query("INSERT INTO settings (key, value) VALUES ('ordering', $1) ON CONFLICT (key) DO NOTHING", [
      JSON.stringify(DEFAULT_SETTINGS),
    ]);
    await db.query("SELECT 1 FROM settings WHERE key = 'ordering' FOR UPDATE");
    const settings = await getOrderingSettings(db);

    const parts: Record<string, [object | undefined, string[]]> = {
      switches: [settings, ["open", "during_buffets", "snow", "weather"]],
      kitchen: [settings.kitchen, ["from", "to"]],
      buffet: [settings.buffets.find((buffet) => buffet.name === name), ["from", "to", "days"]],
    };
    const [target, fields] = (Object.keys(parts).includes(part) && parts[part]) || [undefined, []];
    if (!target) throw new BadInput("This is not on the Ordering page any more. Please reload the page.");
    const changed = Object.keys(now);
    if (changed.length === 0 || !changed.every((field) => fields.includes(field))) throw new BadInput("This can't be changed.");

    const current = target as Record<string, unknown>;
    if (changed.some((field) => current[field] !== was[field] && current[field] !== now[field])) {
      await db.query("ROLLBACK");
      return { settings, clash: true };
    }
    Object.assign(target, now);
    const saved = await write(settings, db);
    await db.query("COMMIT");
    return { settings: saved, clash: false };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}
