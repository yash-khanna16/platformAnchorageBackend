// What is different from house to house. It stands in the settings table, and staff change it on the
// page Messages.
import pool from "../../db";
import { BadInput } from "../ordering/errors";

export type MessageSettings = {
  name: string; // of the house, in full
  number: string; // the one guests write to and call
  houses: string[]; // how the own houses are called when a trip is planned
  address: string;
  by_itself: boolean; // the messages go out without a tap. Not before somebody switches it on
  quiet: number; // so many minutes after the front desk wrote in a chat the software stays out of it
  ride: number; // so many minutes after the pick-up a guest is here
  remind: number; // so many minutes before the pick-up the front desk is told that there is no driver yet
};

const DEFAULTS: MessageSettings = { name: "Anchorage, Delhi", number: "", houses: [], address: "", by_itself: false, quiet: 30, ride: 60, remind: 120 };

export async function messageSettings(): Promise<MessageSettings> {
  const { rows } = await pool.query("SELECT value FROM settings WHERE key = 'messages'");
  return { ...DEFAULTS, ...rows[0]?.value };
}

const words = (most: number, needed = true) => (given: unknown) => {
  if (typeof given !== "string" || given.length > most) throw new BadInput(`Please use at most ${most} letters.`);
  const typed = given.replace(/\s+/g, " ").trim();
  if (needed && !typed) throw new BadInput("Please type something here.");
  if (/[{}*]/.test(typed)) throw new BadInput("Please leave out the signs {, } and *.");
  return typed;
};
const minutes = (least: number, most: number) => (given: unknown) => {
  if (!Number.isInteger(given) || (given as number) < least || (given as number) > most) throw new BadInput(`Please type a number from ${least} to ${most}.`);
  return given;
};
const CHECKS: { [name in keyof MessageSettings]: (given: unknown) => unknown } = {
  name: words(80),
  number: words(20),
  address: words(200, false),
  houses: (given) => {
    if (!Array.isArray(given) || given.length > 20) throw new BadInput("Please type the names with commas between them.");
    return given.map(words(40)).filter(Boolean);
  },
  by_itself: (given) => given === true,
  quiet: minutes(5, 24 * 60),
  ride: minutes(5, 12 * 60),
  remind: minutes(5, 24 * 60),
};

export async function changeSetting(name: unknown, given: unknown) {
  if (typeof name !== "string" || !Object.keys(CHECKS).includes(name)) throw new BadInput("This setting is not known.");
  const value = CHECKS[name as keyof MessageSettings](given);
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('messages', jsonb_build_object($1::text, $2::jsonb))
     ON CONFLICT (key) DO UPDATE SET value = settings.value || excluded.value, modified_at = now()`,
    [name, JSON.stringify(value)]
  );
}
