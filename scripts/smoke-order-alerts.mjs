// Smoke test for order alerts on a running backend. Read-only: it changes nothing and
// leaves no trace in the audit log, so it is safe against the live database.
//
//   node scripts/smoke-order-alerts.mjs http://localhost:8001
//
// It signs itself in with JWT_SECRET_KEY, so run it where the backend's settings are.

import { createRequire } from "node:module";
const jwt = createRequire(import.meta.url)("jsonwebtoken");

const base = process.argv[2] ?? "http://localhost:8000";
const secret = process.env.JWT_SECRET_KEY;
let failed = 0;

const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${detail})`}`);
};

// Connects the way a staff screen does and returns what the server says back.
async function connectScreen(token) {
  const url = `${base}/socket.io/?EIO=4&transport=polling`;
  // The server holds a request open until it has something to say, so never wait for long.
  const talk = async (query, body) => {
    const res = await fetch(url + query, { method: body ? "POST" : "GET", body, signal: AbortSignal.timeout(3000) });
    return res.text();
  };
  let heard = "";
  try {
    const session = `&sid=${JSON.parse((await talk("")).slice(1)).sid}`;
    await talk(session, `40${JSON.stringify(token ? { token } : {})}`);
    for (let i = 0; i < 3 && !/staff_ready|44\{/.test(heard); i++) heard += await talk(session);
    await talk(session, "1");
  } catch (error) {
    heard += ` [${error.name}]`;
  }
  return heard;
}

if (!secret) {
  console.log("FAIL  JWT_SECRET_KEY is not set, so the staff login cannot be checked");
  process.exit(1);
}
const staff = jwt.sign({ email: "release-check", role: "admin" }, secret, { expiresIn: "2m" });
const guest = jwt.sign({ guest_email: "release-check" }, secret, { expiresIn: "2m" });

const refused = (heard) => heard.includes("Please sign in") && !heard.includes("staff_ready");
const none = await connectScreen();
check("order alerts need a login", refused(none), none.slice(0, 120));
const asGuest = await connectScreen(guest);
check("a guest login is refused", refused(asGuest), asGuest.slice(0, 120));
const asStaff = await connectScreen(staff);
check("a staff screen gets order alerts", asStaff.includes("staff_ready"), asStaff.slice(0, 120));

const res = await fetch(`${base}/api/admin/cos/fetchAllOrders`, { headers: { token: staff } });
const orders = res.ok ? await res.json() : null;
check("staff can load the orders", Array.isArray(orders), `got ${res.status}`);
if (Array.isArray(orders)) {
  const recent = (o) => Date.now() - Number(o.created_at) < 12 * 3600 * 1000;
  const waiting = orders.filter((o) => o.status === "Placed");
  console.log(`      Right now: ${waiting.filter(recent).length} waiting to be accepted, ${orders.filter((o) => o.status === "Accepted").length} being prepared, ${waiting.filter((o) => !recent(o)).length} older ones that nobody ever accepted.`);
}

console.log(failed ? `\n${failed} check(s) failed. Do not swap this container in.` : "\nAll good.");
process.exit(failed ? 1 : 0);
