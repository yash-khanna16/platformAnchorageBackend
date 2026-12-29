// Companies that ask for rooms, and guesthouses that ask for a demo of the software.
import { withTransaction } from "../../db";
import { planEmails } from "./outbox";

export type NewRequest = {
  id: string; // made by the browser, so that sending twice brings one email
  topic: "company" | "software";
  name: string;
  company: string;
  phone: string;
  rooms: number | null;
  message: string | null;
};

export async function saveRequest({ id, topic, name, company, phone, rooms, message }: NewRequest): Promise<{ ok: true }> {
  await withTransaction(async (db) => {
    const { rowCount } = await db.query(
      `INSERT INTO website_requests (id, topic, name, company, phone, rooms, message) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [id, topic, name, company, phone, rooms, message]
    );
    if (rowCount) await planEmails(db, id, ["request"]);
  });
  return { ok: true };
}
