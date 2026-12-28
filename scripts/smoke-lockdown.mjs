// Smoke test for a running backend. Read-only: safe against a candidate
// container that talks to the live database.
//
//   node scripts/smoke-lockdown.mjs http://localhost:8001 [room]
//
// `room` is optional: a room with someone staying in it, to check which guest
// details the public endpoints return.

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

// An empty list creates nothing, even on a backend without the fix.
const create = await call("/createlogin", json([]));
check("creating staff logins needs a login", create.status === 401, `got ${create.status}`);

for (const path of ["fetchAllItems", "fetchAllOrders", "fetchAllCouponsAdmin"]) {
  const res = await call(`/api/admin/cos/${path}`);
  check(`ordering admin: ${path} needs a login`, res.status === 401, `got ${res.status}`);
}
const fake = await call("/api/admin/cos/fetchAllItems", { headers: { token: "not-a-real-login" } });
check("a made-up login is refused", fake.status === 400, `got ${fake.status}`);

const zero = await call("/api/cos/addOrder", json({ orderDetails: { booking_id: "none", items: [{ item_id: "none", qty: -1 }] } }));
check("negative quantities are refused", zero.status === 400, `got ${zero.status}`);

const menu = await call("/api/cos/fetchAllItems", { headers: { bookingid: "" } });
check("guest menu still loads", menu.status === 200 && Array.isArray(menu.body), `got ${menu.status}`);

if (room) {
  const hidden = ["guest_phone", "guest_id_number", "document_url", "document_url_back", "remarks", "phone", "id", "otp"];
  for (const path of ["fetchBookingByRoom", "fetchCheckInByBoom"]) {
    const res = await call(`/api/cos/${path}`, { headers: { room } });
    const leaked = [...new Set((Array.isArray(res.body) ? res.body : []).flatMap((row) => hidden.filter((f) => f in row)))];
    check(`${path} hides personal details (${res.body.length ?? 0} rows)`, res.status === 200 && leaked.length === 0, leaked.join(", ") || res.status);
  }
}
check("server is still up", (await call("/")).status === 200, "no answer");
console.log(failed ? `\n${failed} check(s) failed. Do not swap this container in.` : "\nAll good.");
process.exit(failed ? 1 : 0);
