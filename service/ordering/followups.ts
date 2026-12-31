// Three emails that bring guests back to ordering: one after they checked in online, one at tea time to
// those who have not ordered yet, and one after they left.
import pool, { withTransaction } from "../../db";
import { guestName } from "../../models/guestDetailsSql";
import { firstName, Stay } from "./guest";
import { isRealEmail, sendCheckInEmail, sendTeaTimeEmail, sendThankYouEmail, whyNotSent } from "./mail";
import { readDishes, readTreat, Treat } from "./menu";
import { readClock, span, startOfDay } from "./hours";
import { getOrderingSettings } from "./settings";
import { priorityQueue } from "../priorityqueue";
import { neverCame } from "../website/portal";

const MINUTE = 60 * 1000;
const CHECK_IN_EMAIL_DELAY = 35 * MINUTE;

// Towels or a car are orders too, but whoever asked for them may not have seen the menu.
const NO_FOOD_YET = `NOT EXISTS (
  SELECT 1 FROM orders o LEFT JOIN order_details d ON d.order_id::text = o.order_id::text
  WHERE o.booking_id = s.booking_id AND lower(trim(d.category)) IS DISTINCT FROM 'essentials'
)`;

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
// While a buffet stops all orders, the email waits until it ends.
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

// Only while the free dish is still theirs, and only if they have not found the menu yet. Whoever came
// after tea time may have the same offer from that email already.
export async function checkInEmail(booking_id: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT s.booking_id, trim(s.room) AS room, s.checkin, s.checkout, coalesce(s.guest_email, '') AS email,
       coalesce(${guestName("s", "g")}, '') AS name, '' AS phone, 'now' AS state
     FROM bookings s LEFT JOIN guests g ON g.email = s.guest_email
     WHERE s.booking_id = $1 AND s.checkout > now() AND ${NO_FOOD_YET}
       AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'tea_time_email:' || s.booking_id)`,
    [booking_id]
  );
  const stay: Stay | undefined = rows[0];
  if (!stay || !isRealEmail(stay.email)) return false;

  const treat = await readTreat(stay);
  if (!treat) return false;
  const services = (await readDishes()).some((dish) => dish.service && dish.available);
  await sendCheckInEmail(stay.email.trim(), firstName(stay.name) ?? "there", stay.room, treat, services);
  return true;
}

// Every stay, running or over, with the address and the name each in one spelling.
const STAYS = `stays AS (
  SELECT s.booking_id, s.room, s.checkin, s.checkout, lower(trim(s.guest_email)) AS email, s.guest,
    lower(regexp_replace(trim(s.guest), '\\s+', ' ', 'g')) AS name
  FROM (
    SELECT b.booking_id, trim(b.room) AS room, b.checkin, b.checkout, b.guest_email, coalesce(${guestName("b", "g")}, '') AS guest
    FROM (
      SELECT booking_id, room, checkin, checkout, guest_email, guest_name FROM bookings
      UNION ALL SELECT booking_id, room, checkin, checkout, guest_email, guest_name FROM logs
    ) b LEFT JOIN guests g ON g.email = b.guest_email
  ) s
)`;
// An address used for several people belongs to a company or an agent.
const OWN_ADDRESS = "(SELECT count(DISTINCT other.name) FROM stays other WHERE other.email = s.email) = 1";

// ---- At tea time

// Most food is ordered between 4 and 8 pm. The quarter of an hour is for a server that is just being restarted.
const TEA_TIME = { from: "16:00", to: "16:15" };

// Guests in the house who have not ordered and still have a free dish, with two snacks or more for it. An hour
// after the check-in they have arrived, and an hour before the check-out there is still time to eat. Once per stay:
// the mark counts for the address, because a room change makes a new booking of the same stay. Nobody gets it on
// top of the check-in email.
export async function guestsAtTeaTime(at = Date.now()): Promise<{ stay: Stay; treat: Treat }[]> {
  const { rows } = await pool.query(
    `WITH ${STAYS}
     SELECT DISTINCT ON (s.email) s.booking_id, s.room, s.checkin, s.checkout, s.email, s.guest AS name, '' AS phone, 'now' AS state
     FROM stays s
     WHERE s.checkin < now() - interval '1 hour' AND s.checkout > now() + interval '1 hour'
       AND ${OWN_ADDRESS}
       AND NOT ${neverCame("s.booking_id")}
       AND NOT EXISTS (SELECT 1 FROM arrivals a WHERE a.booking_id = s.booking_id AND a.checked_in_at IS NOT NULL AND a.arrived_at IS NULL) -- still in the car
       AND ${NO_FOOD_YET}
       AND NOT EXISTS (
         SELECT 1 FROM stays other JOIN settings sent ON sent.key = 'tea_time_email:' || other.booking_id WHERE other.email = s.email
       )
       AND NOT EXISTS (
         SELECT 1 FROM settings plan
         WHERE plan.key = 'check_in_email:' || s.booking_id AND (NOT plan.value ? 'done' OR plan.modified_at > now() - interval '2 hours')
       )
     ORDER BY s.email, s.checkin DESC`
  );
  const guests: { stay: Stay; treat: Treat }[] = [];
  for (const stay of rows as Stay[]) {
    const treat = isRealEmail(stay.email) && (await readTreat(stay, at));
    if (treat && treat.snacks.length > 1) guests.push({ stay, treat });
  }
  return guests;
}

export async function sendTeaTimeEmails(at = Date.now()): Promise<number> {
  const [from, to] = span(TEA_TIME, startOfDay(at));
  if (at < from || at >= to) return 0;
  const now = readClock(await getOrderingSettings(), at);
  if (now.phase === "stopped" || now.buffet) return 0;

  await pool.query("DELETE FROM settings WHERE starts_with(key, 'tea_time_email:') AND modified_at < now() - interval '30 days'");
  let sent = 0;
  for (const { stay, treat } of await guestsAtTeaTime(at)) {
    try {
      // Marked before it is sent: a crash can skip a guest, but nobody gets it twice.
      const { rowCount } = await pool.query("INSERT INTO settings (key, value) VALUES ($1, '{}') ON CONFLICT (key) DO NOTHING", [
        `tea_time_email:${stay.booking_id}`,
      ]);
      if (!rowCount) continue;
      await sendTeaTimeEmail(stay.email, firstName(stay.name) ?? "there", stay.room, treat);
      sent += 1;
    } catch (error) {
      console.error("Tea time email failed:", whyNotSent(error));
    }
  }
  if (sent) console.log(`${sent} tea time emails sent`);
  return sent;
}

export function startTeaTimeEmails() {
  setInterval(() => {
    sendTeaTimeEmails().catch((error) => console.error("Tea time emails failed:", error));
  }, MINUTE);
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
      `WITH ${STAYS}
       SELECT DISTINCT ON (s.email) s.email, s.booking_id
       FROM stays s
       WHERE s.checkout > greatest($1::timestamptz, now() - interval '1 day') AND s.checkout <= now() - interval '2 hours'
         AND ${OWN_ADDRESS}
         AND NOT ${neverCame("s.booking_id")}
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
