// Smoke test for the online check-in. Read-only: safe against a candidate container that
// talks to the live database. Run it where the server's settings are.
//
//   node scripts/smoke-checkin.mjs http://localhost:8001
import pg from "pg";

const base = process.argv[2] ?? "http://localhost:8000";
let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${detail})`}`);
};

const res = await fetch(`${base}/api/ordering/checkin`, { headers: { room: "check" } });
const answer = res.ok ? await res.json() : null;
check("check-in: nobody waits in a room that does not exist", answer?.people?.length === 0, `got ${res.status}`);

const { DB_USER: user, DB_PASSWORD: password, DB_HOST: host, DB_PORT: port, DB_DATABASE: database } = process.env;
const db = new pg.Client({ user, password, host, port: Number(port), database, ssl: { rejectUnauthorized: false } });
await db.connect();
const { rows } = await db.query("SELECT to_regclass('checkin_photos') IS NOT NULL AS there");
await db.end();
check("check-in: the list of photos is there", rows[0].there, "the database script 2026-12-29_checkin_photos.sql has not run");

process.exit(failed ? 1 : 0);
