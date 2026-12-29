// Low ratings, 3 stars or fewer: staff see who is still waiting for a call, and the guest gets
// one short email. Each one is a row in the settings table, so a restart loses nobody.
// A rating given before this existed has no row: nobody has to follow it up.
import pool from "../../db";
import { guestName } from "../../models/guestDetailsSql";
import { firstName } from "./guest";
import { isRealEmail, sendSorryEmail } from "./mail";

const MINUTE = 60 * 1000;
const EMAIL_DELAY = 15 * MINUTE;

export type Rated = { kind: "stay" | "order"; id: string }; // the booking or the order number

const PREFIX = "low_rating:";
const keyOf = (rated: Rated) => `${PREFIX}${rated.kind}:${rated.id}`;

export function ratedFrom(text: unknown): Rated | null {
  const [, kind, id] = /^(stay|order):(.+)$/.exec(String(text ?? "")) ?? [];
  return id ? { kind: kind as Rated["kind"], id } : null;
}

const STAYS = "(SELECT booking_id, guest_email, guest_name FROM bookings UNION ALL SELECT booking_id, guest_email, guest_name FROM logs)";

// Every rating that is low right now. A guest can still change the stars of an order.
const LOW_NOW = `(
  SELECT '${PREFIX}stay:' || booking_id AS key, booking_id FROM feedback WHERE type = 'stay' AND rating BETWEEN 1 AND 3
  UNION ALL
  SELECT '${PREFIX}order:' || order_id::text, booking_id FROM orders WHERE rating BETWEEN 1 AND 3
)`;

// Call it after every rating. It never gets in the way of the rating itself.
export async function noteRating(rated: Rated): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO settings (key, value)
       SELECT low.key, jsonb_build_object('booking_id', low.booking_id, 'at', now()) FROM ${LOW_NOW} low WHERE low.key = $1
       ON CONFLICT (key) DO UPDATE SET value = settings.value || jsonb_build_object('at', now()), modified_at = now()
         WHERE NOT settings.value ? 'email'`,
      [keyOf(rated)]
    );
  } catch (error) {
    console.error("Low rating could not be noted:", error);
  }
}

// ---- For staff

export async function countOpenLowRatings(): Promise<number> {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS open FROM settings s
     WHERE starts_with(s.key, '${PREFIX}') AND NOT s.value ? 'done'
       AND EXISTS (SELECT 1 FROM ${LOW_NOW} low JOIN ${STAYS} stay USING (booking_id) WHERE low.key = s.key)`
  );
  return rows[0].open;
}

// "open", "done" or nothing for each rating that has a row, by its text such as "order:44".
export async function readFollowUps(): Promise<Map<string, "open" | "done">> {
  const { rows } = await pool.query(
    `SELECT substr(key, length('${PREFIX}') + 1) AS rated, value ? 'done' AS done FROM settings WHERE starts_with(key, '${PREFIX}')`
  );
  return new Map(rows.map((row: any) => [row.rated, row.done ? "done" : "open"]));
}

export async function markFollowedUp(rated: Rated, done: boolean, by: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE settings SET modified_at = now(),
       value = CASE WHEN $2::boolean THEN value || jsonb_build_object('done', now(), 'by', $3::text) ELSE value - 'done' - 'by' END
     WHERE key = $1`,
    [keyOf(rated), done, by]
  );
  return rowCount === 1;
}

// ---- For the guest

// Marked before it is sent: a crash can skip a guest, but nobody gets it twice.
export async function sendDueSorryEmails(): Promise<number> {
  const { rows } = await pool.query(
    `UPDATE settings s SET value = s.value || '{"email": "none"}', modified_at = now()
     WHERE starts_with(s.key, '${PREFIX}') AND NOT s.value ? 'email'
       AND (s.value->>'at')::timestamptz <= now() - $1 * interval '1 millisecond'
       AND EXISTS (SELECT 1 FROM ${LOW_NOW} low WHERE low.key = s.key)
     RETURNING s.key`,
    [EMAIL_DELAY]
  );
  let sent = 0;
  for (const { key } of rows) {
    try {
      if (await sorryEmail(key)) sent += 1;
    } catch (error) {
      console.error("Email after a low rating failed:", error);
    }
  }
  return sent;
}

// Once per stay, and never to an address used for several people: it belongs to a company or an agent.
async function sorryEmail(key: string): Promise<boolean> {
  const { rows } = await pool.query(
    `WITH stays AS (
       SELECT s.booking_id, lower(trim(s.guest_email)) AS email, coalesce(${guestName("s", "g")}, '') AS name
       FROM ${STAYS} s LEFT JOIN guests g ON g.email = s.guest_email
     )
     SELECT s.booking_id, s.email, s.name FROM settings low JOIN stays s ON s.booking_id = low.value->>'booking_id'
     WHERE low.key = $1
       AND (SELECT count(DISTINCT lower(regexp_replace(trim(other.name), '\\s+', ' ', 'g'))) FROM stays other WHERE other.email = s.email) = 1
       AND NOT EXISTS (
         SELECT 1 FROM settings other
         WHERE starts_with(other.key, '${PREFIX}') AND other.value->>'booking_id' = s.booking_id AND other.value->>'email' = 'sent'
       )
     LIMIT 1`,
    [key]
  );
  const guest = rows[0];
  const rated = ratedFrom(key.slice(PREFIX.length));
  if (!guest || !rated || !isRealEmail(guest.email)) return false;
  await pool.query(`UPDATE settings SET value = value || '{"email": "sent"}', modified_at = now() WHERE key = $1`, [key]);
  await sendSorryEmail(guest.email, firstName(guest.name) ?? "Guest", rated.kind === "order" ? rated.id : null);
  return true;
}

export function startSorryEmails() {
  const look = () => sendDueSorryEmails().catch((error) => console.error("Emails after low ratings failed:", error));
  setInterval(look, MINUTE);
  look();
}
