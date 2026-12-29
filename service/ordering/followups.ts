// Two emails that bring guests back to ordering: one after they checked in online, and
// one after they left.
import pool, { withTransaction } from "../../db";
import { guestName } from "../../models/guestDetailsSql";
import { firstName, Stay } from "./guest";
import { isRealEmail, sendCheckInEmail, sendThankYouEmail } from "./mail";
import { readDishes } from "./menu";
import { readClock } from "./hours";
import { readOffers } from "./offers";
import { getOrderingSettings } from "./settings";
import { priorityQueue } from "../priorityqueue";

const MINUTE = 60 * 1000;
const CHECK_IN_EMAIL_DELAY = 35 * MINUTE;

// ---- 35 minutes after the online check-in

// Who is waiting for it is kept in the settings table, so a restart of the server loses nobody.
// One row per stay, also after sending: checking in twice does not bring a second email.
const planKey = (booking_id: string) => `check_in_email:${booking_id}`;

export function planCheckInEmail(booking_id: string) {
  // Arrived before the welcome email went out: "we look forward to your stay" would come too late.
  priorityQueue.removeById(booking_id);
  pool
    .query(
      `INSERT INTO settings (key, value) VALUES ($1, jsonb_build_object('due', now() + $2 * interval '1 millisecond'))
       ON CONFLICT (key) DO NOTHING`,
      [planKey(booking_id), CHECK_IN_EMAIL_DELAY]
    )
    .catch((error: unknown) => console.error("Check-in email could not be planned:", error));
}

// Marked before it is sent: a crash can skip a guest, but nobody gets it twice.
// During a buffet nothing can be ordered, so the email waits until it ends.
export async function sendDueCheckInEmails(): Promise<number> {
  if (readClock(await getOrderingSettings()).phase === "buffet") return 0;
  const { rows } = await pool.query(
    `UPDATE settings SET value = value || '{"done": true}', modified_at = now()
     WHERE starts_with(key, 'check_in_email:') AND NOT value ? 'done' AND (value->>'due')::timestamptz <= now()
     RETURNING substr(key, length('check_in_email:') + 1) AS booking_id`
  );
  let sent = 0;
  for (const { booking_id } of rows) {
    try {
      if (await checkInEmail(booking_id)) sent += 1;
    } catch (error) {
      console.error("Check-in email failed:", error);
    }
  }
  // Nobody checks in again a month later.
  await pool.query("DELETE FROM settings WHERE starts_with(key, 'check_in_email:') AND modified_at < now() - interval '30 days'");
  return sent;
}

export function startCheckInEmails() {
  const look = () => sendDueCheckInEmails().catch((error) => console.error("Check-in emails failed:", error));
  setInterval(look, MINUTE);
  look();
}

// Only while the free dish is still theirs, and only if they have not found the menu yet.
export async function checkInEmail(booking_id: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT s.booking_id, trim(s.room) AS room, s.checkin, s.checkout, coalesce(s.guest_email, '') AS email,
       coalesce(${guestName("s", "g")}, '') AS name, '' AS phone, 'now' AS state
     FROM bookings s LEFT JOIN guests g ON g.email = s.guest_email
     WHERE s.booking_id = $1 AND s.checkout > now()
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.booking_id = s.booking_id)`,
    [booking_id]
  );
  const stay: Stay | undefined = rows[0];
  if (!stay || !isRealEmail(stay.email)) return false;

  const dishes = await readDishes();
  for (const offer of await readOffers(stay)) {
    if (offer.type !== "free_item") continue;
    const dish = dishes.find((d) => d.available && offer.free.some((free) => free.item_id === d.item_id));
    if (!dish) continue;
    await sendCheckInEmail(stay.email.trim(), firstName(stay.name) ?? "there", stay.room, dish.name, offer.text);
    return true;
  }
  return false;
}

// ---- 2 hours after check-out

// How far it got is kept in the settings table. The first run only notes the time, so
// nobody who left before the release is written to. The mark moves before anything is
// sent: a crash can skip a guest, but nobody is thanked twice.
export async function thankGuestsWhoLeft(): Promise<number> {
  const guests = await withTransaction(async (db) => {
    await db.query(
      `INSERT INTO settings (key, value) VALUES ('thank_you_emails', jsonb_build_object('upTo', now()))
       ON CONFLICT (key) DO NOTHING`
    );
    const { rows: marks } = await db.query("SELECT value->>'upTo' AS up_to FROM settings WHERE key = 'thank_you_emails' FOR UPDATE");
    const { rows } = await db.query(
      `WITH stays AS (
         SELECT s.booking_id, s.checkin, s.checkout, lower(trim(s.guest_email)) AS email,
           lower(regexp_replace(trim(coalesce(${guestName("s", "g")}, '')), '\\s+', ' ', 'g')) AS name
         FROM (
           SELECT booking_id, checkin, checkout, guest_email, guest_name FROM bookings
           UNION ALL SELECT booking_id, checkin, checkout, guest_email, guest_name FROM logs
         ) s LEFT JOIN guests g ON g.email = s.guest_email
       )
       SELECT DISTINCT ON (s.email) s.email, s.booking_id
       FROM stays s
       WHERE s.checkout > greatest($1::timestamptz, now() - interval '1 day') AND s.checkout <= now() - interval '2 hours'
         -- an address used for several people belongs to a company or an agent
         AND (SELECT count(DISTINCT other.name) FROM stays other WHERE other.email = s.email) = 1
         -- a room change closes one booking and opens the next; that guest has not left
         AND NOT EXISTS (
           SELECT 1 FROM stays next
           WHERE next.email = s.email AND next.booking_id <> s.booking_id
             AND next.checkout > s.checkout AND next.checkin < s.checkout + interval '12 hours'
         )
       ORDER BY s.email, s.checkout DESC`,
      [marks[0].up_to]
    );
    await db.query(
      `UPDATE settings SET value = jsonb_build_object('upTo', greatest($1::timestamptz, now() - interval '2 hours')), modified_at = now()
       WHERE key = 'thank_you_emails'`,
      [marks[0].up_to]
    );
    return rows.filter((guest: any) => isRealEmail(guest.email));
  });

  let sent = 0;
  for (const guest of guests) {
    try {
      await sendThankYouEmail(guest.email, guest.booking_id);
      sent += 1;
    } catch (error) {
      console.error("Thank-you email failed:", error);
    }
  }
  return sent;
}

export function startThankYouEmails() {
  setInterval(() => {
    thankGuestsWhoLeft().catch((error) => console.error("Thank-you emails failed:", error));
  }, 5 * MINUTE);
  thankGuestsWhoLeft().catch((error) => console.error("Thank-you emails failed:", error));
}
