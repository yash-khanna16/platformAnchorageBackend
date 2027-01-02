// Smoke test for a running backend. Read-only: safe against a candidate
// container that talks to the live database.
//
//   node scripts/smoke-lockdown.mjs http://localhost:8001 [room]
//
// `room` is optional: a room with someone staying in it, to check which guest
// details check-in returns.

const base = process.argv[2] ?? "http://localhost:8000";
const room = process.argv[3];
let failed = 0;

const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${detail})`}`);
};
const call = async (path, options = {}) => {
  const res = await fetch(base + path, options);
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
};
const json = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

check("server is up", (await call("/")).status === 200, "no answer");

const create = await call("/api/staff/add", json({}));
check("adding staff needs a login", create.status === 401, `got ${create.status}`);

for (const path of ["fetchAllItems", "fetchAllOrders", "fetchAllCouponsAdmin"]) {
  const res = await call(`/api/admin/cos/${path}`);
  check(`ordering admin: ${path} needs a login`, res.status === 401, `got ${res.status}`);
}
const fake = await call("/api/admin/cos/fetchAllItems", { headers: { token: "not-a-real-login" } });
check("a made-up login is refused", fake.status === 401, `got ${fake.status}`);

const cart = async (qty) => (await call("/api/ordering/cart", json({ room: "check", kind: "food", items: [{ id: "none", qty }] }))).status;
const [one, negative] = [await cart(1), await cart(-1)];
check("the cart opens, and negative quantities are refused", one === 200 && negative === 400, `got ${one} and ${negative}`);

// Of the guest app before December 2026 only the rating of a stay is left under /api/cos.
const closed = {
  GET: ["fetchBookingByRoom", "sendOTPbyEmail", "fetchAllItems", "verifyOTP", "fetchOrdersByBookingId", "fetchBookingByBookingId", "fetchSchedule", "updateFeedback", "fetchAllCoupons", "fetchGuestDataByEmail", "fetchCheckInByBoom"],
  POST: ["addOrder", "validateCoupon", "checkinGuest"],
};
const open = [];
for (const [method, paths] of Object.entries(closed)) {
  for (const path of paths) if ((await call(`/api/cos/${path}`, method === "POST" ? json({}) : {})).status !== 404) open.push(path);
}
check("the addresses of the earlier guest app are closed", open.length === 0, `still open: ${open.join(", ")}`);

const found = await call("/api/ordering/checkin", { headers: { room: room ?? "check" } });
const people = found.body.people;
const leaked = [...new Set((people ?? []).flatMap(Object.keys))].filter((field) => !["id", "name", "rank", "email", "done"].includes(field));
check(`check-in finds a room and hides personal details (${people?.length ?? 0} guests)`, found.status === 200 && Array.isArray(people) && leaked.length === 0, leaked.join(", ") || `got ${found.status}`);
check("server is still up", (await call("/")).status === 200, "no answer");
console.log(failed ? `\n${failed} check(s) failed. Do not swap this container in.` : "\nAll good.");
process.exit(failed ? 1 : 0);
