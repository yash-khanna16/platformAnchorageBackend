// Takes away a test booking made on the live website, with everything that came of it.
//
//   sudo docker exec platformAnchorageBackend node scripts/remove-test-booking.js K7M2Q
//
// Book under the name "Website Test". Other bookings are not touched, so a wrong code can't hit a guest.
const { Client } = require("pg");

const NAME = "Website Test";
const code = String(process.argv[2] ?? "").trim().toUpperCase();
const { DB_USER: user, DB_PASSWORD: password, DB_HOST: host, DB_PORT: port, DB_DATABASE: database } = process.env;
const db = new Client({ user, password, host, port: Number(port), database, ssl: { rejectUnauthorized: false } });

async function remove() {
  await db.query("BEGIN");
  const { rows } = await db.query("SELECT id, name, email FROM website_bookings WHERE code = $1 FOR UPDATE", [code]);
  if (!rows[0]) throw new Error(`there is no booking ${code || "without a code"}`);
  const { id, name, email } = rows[0];
  if (name !== NAME) throw new Error(`booking ${code} is not under the name "${NAME}"`);

  const { rows: rooms } = await db.query("DELETE FROM website_rooms WHERE website_id = $1 RETURNING booking_id", [id]);
  const stays = rooms.map(({ booking_id }) => booking_id);
  const emails = [email];
  for (const table of ["bookings", "logs"]) {
    const { rows: gone } = await db.query(`DELETE FROM ${table} WHERE booking_id = ANY($1) RETURNING guest_email`, [stays]);
    emails.push(...gone.map(({ guest_email }) => guest_email));
  }
  await db.query("DELETE FROM meals WHERE booking_id = ANY($1)", [stays]);
  await db.query("DELETE FROM guests WHERE email = ANY($1) AND name = $2 AND company = 'WEBSITE'", [emails, NAME]);
  await db.query("DELETE FROM website_emails WHERE about = $1", [id]);
  await db.query("DELETE FROM website_bookings WHERE id = $1", [id]);
  await db.query("COMMIT");
  console.log(`DONE. Booking ${code} with ${stays.length} room(s) is gone.`);
}

db.connect()
  .then(remove)
  .catch((error) => {
    console.log(`STOPPED: ${error.message}. Nothing was changed.`);
    process.exitCode = 1;
  })
  .finally(() => db.end());
