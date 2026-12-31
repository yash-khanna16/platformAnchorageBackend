// Smoke test for the menu of the new ordering. Read-only: safe against a candidate
// container that talks to the live database.
//
//   node scripts/smoke-guest-menu.mjs http://localhost:8001

const base = process.argv[2] ?? "http://localhost:8000";

const res = await fetch(`${base}/api/ordering/menu`, { headers: { room: "check" } });
const menu = res.ok ? await res.json() : null;
const why = menu ? "" : `got ${res.status}: has the database script run?`;
const dishes = menu?.dishes ?? [];
const services = (menu?.services?.groups ?? []).flatMap((group) => group.services);

let failed = 0;
const check = (ok, what, problem) => {
  console.log(ok ? `PASS  ${what}` : `FAIL  ${what}  (${why || problem})`);
  if (!ok) failed++;
};
check(dishes.length > 0 && dishes.every((dish) => dish.name && Number.isInteger(dish.price) && dish.price > 0), `the new menu opens with ${dishes.length} dishes`, "no dishes, or no prices");
check(services.length > 0 && services.every((one) => one.name && Number.isInteger(one.price)), `guests can ask for ${services.length} services`, "no services: has the database script of the room requests run?");
process.exit(failed ? 1 : 0);
