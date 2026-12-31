// Smoke test for the messages to guests. Read-only: safe against a candidate container that talks to
// the live database. It prints numbers, never names. Run it where the server's settings are.
//
//   node scripts/smoke-messages.mjs http://localhost:8001
import { readLogins, tokenFor } from "./check-login.mjs";

const base = process.argv[2] ?? "http://localhost:8000";
let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${detail})`}`);
};
const read = async (path, headers) => {
  const res = await fetch(base + path, { headers });
  return { status: res.status, data: res.ok ? await res.json() : null };
};
const SCRIPT = "has the database script 2027-01-02_guest_messages.sql run?";

const owner = (await readLogins()).find(({ access }) => access.includes("full"));
if (!owner) {
  console.log("FAIL  nobody has full access, so the staff login cannot be checked");
  process.exit(1);
}
const token = tokenFor(owner);
const day = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // today in India

const closed = await read(`/api/admin/messages/fetchArrivals?day=${day}`);
check("messages: closed without a staff login", closed.status === 401, `got ${closed.status}`);

const arrivals = await read(`/api/admin/messages/fetchArrivals?day=${day}`, { token });
check("messages: today's arrivals open", Array.isArray(arrivals.data?.guests), `got ${arrivals.status}: ${SCRIPT}`);
const waiting = await read("/api/admin/messages/fetchWaiting", { token });
check("messages: what waits for the front desk opens", Array.isArray(waiting.data), `got ${waiting.status}: ${SCRIPT}`);
const page = await read("/api/admin/messages/fetchTexts", { token });
const { messages = [], settings, connected } = page.data ?? {};
check("messages: the page with all texts opens", messages.length > 0, `got ${page.status}: ${SCRIPT}`);
check("messages: the house has a name and a number", !!settings?.name && !!settings.number, "the row messages is missing in the table settings");

const guests = arrivals.data?.guests ?? [];
console.log(`      ${guests.length} guests arrive today, ${guests.filter(({ to }) => to.number).length} with a number that WhatsApp can use, ${waiting.data?.length} things wait for the front desk`);
console.log(`      ${messages.filter(({ on }) => on).length} of ${messages.length} messages are on, the number is ${connected ? "" : "not "}connected, by themselves: ${settings?.by_itself ? "yes" : "no"}`);

const link = await fetch(`${base}/api/ordering/link`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"code":"check"}' });
const answer = link.ok ? await link.json() : null;
check("messages: a personal link that nobody has opens nothing", answer?.ok === false && answer.reason === "gone", `got ${link.status}`);

process.exit(failed ? 1 : 0);
