// What is different from house to house. It stands in the settings table, so that another number or
// another house needs no new version.
import pool from "../../db";

export type MessageSettings = {
  name: string; // of the house, in full
  number: string; // the one guests write to and call
  houses: string[]; // how the own houses are called when a trip is planned
  by_itself: boolean; // driver details go out without a tap. Not before somebody switches it on
  address: string; // for the booking confirmation, with a link to the map
  map: string;
};

const DEFAULTS: MessageSettings = { name: "Anchorage, Delhi", number: "", houses: [], by_itself: false, address: "", map: "" };

export type House = Pick<MessageSettings, "name" | "number">;

export async function messageSettings(): Promise<MessageSettings> {
  const { rows } = await pool.query("SELECT value FROM settings WHERE key = 'messages'");
  return { ...DEFAULTS, ...rows[0]?.value };
}

export async function sendByItself(on: boolean) {
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('messages', jsonb_build_object('by_itself', $1::boolean))
     ON CONFLICT (key) DO UPDATE SET value = settings.value || excluded.value, modified_at = now()`,
    [on]
  );
}
