// Smoke test for the menu of the new ordering. Read-only: safe against a candidate
// container that talks to the live database.
//
//   node scripts/smoke-guest-menu.mjs http://localhost:8001

const base = process.argv[2] ?? "http://localhost:8000";

const res = await fetch(`${base}/api/ordering/menu`, { headers: { room: "check" } });
const menu = res.ok ? await res.json() : null;
const ok = menu?.dishes?.length > 0 && menu.dishes.every((dish) => dish.name && Number.isInteger(dish.price) && dish.price > 0);

console.log(
  ok
    ? `PASS  the new menu opens with ${menu.dishes.length} dishes`
    : `FAIL  the new menu does not open  (${menu ? "no dishes, or no prices" : `got ${res.status}: has the database script run?`})`
);
process.exit(ok ? 0 : 1);
