// Smoke test for the prices the guest app shows. Read-only: safe against a candidate
// container that talks to the live database.
//
//   node scripts/smoke-guest-prices.mjs http://localhost:8001

const base = process.argv[2] ?? "http://localhost:8000";

const res = await fetch(`${base}/api/cos/fetchAllItems`, { headers: { bookingid: "" } });
const items = res.ok ? await res.json() : null;
const wrong = Array.isArray(items)
  ? items.filter((item) => typeof item.price !== "number" || item.final_price !== item.price + Math.round((item.price * 5) / 100))
  : [];
const ok = Array.isArray(items) && items.length > 0 && wrong.length === 0;

console.log(
  ok
    ? `PASS  all ${items.length} menu items have a final price with GST`
    : `FAIL  menu items need a final price with GST  (${items ? `${wrong.length} of ${items.length} wrong` : `got ${res.status}`})`
);
process.exit(ok ? 0 : 1);
