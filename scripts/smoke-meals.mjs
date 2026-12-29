// Smoke test for the daily meal list. Read-only: it changes nothing and leaves no trace in the
// audit log, so it is safe against a candidate container that talks to the live database. It
// prints numbers, never names.
//
//   node scripts/smoke-meals.mjs http://localhost:8001
//
// It signs in as somebody with full access, so run it where the server's settings are.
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

const owner = (await readLogins()).find(({ access }) => access.includes("full"));
if (!owner) {
  console.log("FAIL  nobody has full access, so the staff login cannot be checked");
  process.exit(1);
}
const token = tokenFor(owner);
const day = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // today in India

const closed = await read("/api/admin/meals/fetchDay", { day });
check("meals: closed without a staff login", closed.status === 401, `got ${closed.status}`);

const list = await read("/api/admin/meals/fetchDay", { day, token });
check("meals: today's list opens", Array.isArray(list.data?.guests), `got ${list.status}: has the database script run?`);
for (const meal of ["breakfast", "lunch", "dinner"]) {
  const cells = (list.data?.guests ?? []).map((guest) => guest.meals[meal]);
  const add = (kind) => cells.reduce((sum, cell) => sum + cell[kind], 0);
  const count = (state) => cells.filter((cell) => cell.state === state).length;
  console.log(`      ${meal}: ${cells.length} guests, veg ${add("veg")}, non-veg ${add("nonveg")}, suggested ${count("suggested")}, to decide ${count("new")}`);
}

const news = await read("/api/admin/meals/fetchNews", { token });
check("meals: the questions from the buffet open", Array.isArray(news.data?.requests), `got ${news.status}`);

const guest = await read("/api/ordering/meal", { room: "check" });
check("meals: a guest's phone knows which meal is on, or the next one", !!guest.data && ("now" in guest.data) && ("next" in guest.data), `got ${guest.status}`);

const door = await read("/api/ordering/checkin", { room: "check" });
check("meals: the check-in answers with the meal", !!door.data && "eating" in door.data && door.data.people.length === 0, `got ${door.status}`);
check("meals: nobody eats in a room that does not exist", !door.data?.eating?.people?.length, "somebody is listed");

process.exit(failed ? 1 : 0);
