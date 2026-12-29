// Emails about website bookings and requests.
//
// Each one is written down together with what it is about, and sent a moment later. If the mail
// server doesn't answer, it is tried again, each time after a longer pause.
import type { PoolClient } from "pg";
import pool from "../../db";

export type Kind = "booked" | "booked_desk" | "cancelled" | "cancelled_desk" | "request";

const MAX_TRIES = 10; // after about 17 hours

// One that is still waiting goes out now, and says what is true at that moment.
export async function planEmails(db: Pick<PoolClient, "query">, about: string, kinds: Kind[]) {
  await db.query(
    `WITH waiting AS (
       UPDATE website_emails SET tries = 0, due_at = now() WHERE about = $1 AND kind = ANY($2) AND sent_at IS NULL RETURNING kind
     )
     INSERT INTO website_emails (about, kind) SELECT $1, kind FROM unnest($2::text[]) AS kind WHERE kind NOT IN (SELECT kind FROM waiting)`,
    [about, kinds]
  );
}

// The next try is set before sending: a crash can't send the same email over and over.
export async function sendDueEmails(send: (kind: Kind, about: string) => Promise<void>): Promise<number> {
  let sent = 0;
  for (;;) {
    const { rows } = await pool.query(
      `UPDATE website_emails SET tries = tries + 1, due_at = now() + interval '1 minute' * power(2, tries)
       WHERE id = (
         SELECT id FROM website_emails WHERE sent_at IS NULL AND due_at <= now() AND tries < $1
         ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       RETURNING id, kind, about, tries`,
      [MAX_TRIES]
    );
    if (!rows[0]) return sent;
    const { id, kind, about, tries } = rows[0];
    try {
      await send(kind, about);
      // Planned again while it was on its way: then it goes out once more.
      await pool.query("UPDATE website_emails SET sent_at = now() WHERE id = $1 AND tries = $2", [id, tries]);
      sent += 1;
    } catch (error) {
      console.error(`Website email ${id} (${kind}) failed, try ${tries} of ${MAX_TRIES}:`, error);
    }
  }
}
