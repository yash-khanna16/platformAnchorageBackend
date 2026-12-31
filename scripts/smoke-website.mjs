// Smoke test for bookings on the website. Read-only: safe against a candidate container that
// talks to the live database. Run it where the server's settings are.
//
//   node scripts/smoke-website.mjs http://localhost:8001
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { listBookings } = require("../dist/service/website/bookings.js");
const { readForStaff } = require("../dist/service/website/settings.js");
const { default: pool } = require("../dist/db.js");

const base = process.argv[2] ?? "http://localhost:8000";
let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${detail})`}`);
};
const SCRIPTS = "have the database scripts 2026-12-29_booking_website.sql, 2026-12-29_this_guesthouse.sql and 2026-12-31_website_email_code.sql run?";
const works = (name, work) => work().then((ok) => check(name, ok, SCRIPTS), (error) => check(name, false, `${error.message}, ${SCRIPTS}`));

const start = await fetch(`${base}/api/site/start`);
const answer = start.ok ? await start.json() : null;
check("website: the first page has its facts and room types", !!answer?.house?.name && Array.isArray(answer.types), `got ${start.status}, ${SCRIPTS}`);

const empty = await fetch(`${base}/api/site/book`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
check("website: a booking without anything in it is refused", empty.status === 400, `got ${empty.status}`);

const stranger = await fetch(`${base}/api/admin/website/fetchWebsiteBookings`);
check("website: the list of bookings needs a login", stranger.status === 401, `got ${stranger.status}`);

await works("website: the desk's list of bookings opens", async () => Array.isArray(await listBookings()));
await works("website: a booking knows if its email was checked", async () => !!(await pool.query("SELECT unchecked FROM website_bookings LIMIT 1")));
await works("website: the desk's settings open", async () => (await readForStaff()).roomTypes.length > 0);
await works("website: the tables for emails and requests are there", async () => {
  const { rows } = await pool.query("SELECT (SELECT count(*) FROM website_emails) AS emails, (SELECT count(*) FROM website_requests) AS requests");
  return rows.length === 1;
});

process.exit(failed ? 1 : 0);
