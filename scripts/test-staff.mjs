// A new staff login, tried on the live site. Somebody adds it on Manage Staff, with "+stafftest"
// before the @ of an address they can read, and this finds it by that. It changes the ticks and
// removes the login with the server's own addresses, in the name of whoever added it. With "View
// only" it also tries a change in every part of the staff app, and opens every page.
//
//   sudo docker exec platformAnchorageBackend node --experimental-fetch scripts/test-staff.mjs look
//   sudo docker exec platformAnchorageBackend node --experimental-fetch scripts/test-staff.mjs ticks orders,menu
//   sudo docker exec platformAnchorageBackend node --experimental-fetch scripts/test-staff.mjs end
import { tokenFor, withDatabase } from "./check-login.mjs";

// For every tick something of the server that only shows. The last one is for the owners alone.
const DOORS = [
  ["bookings", "/api/admin/instantAvailableRooms"],
  ["meals", "/api/admin/fetchMealsByDate"],
  ["transport", "/api/movement/fetchAllDrivers"],
  ["orders", "/api/admin/cos/fetchAllOrders"],
  ["menu", "/api/admin/cos/fetchAllCouponsAdmin"],
  ["reports", "/api/admin/countLowRatings"],
  ["reports", "/api/admin/fetchAuditLog"],
  ["full", "/api/staff/people"],
];
// Changes that somebody with "View only" is refused. They name no booking, trip, order or dish, so
// they would change nothing for an owner either.
const CHANGES = [
  ["/api/admin/deleteBooking"],
  ["/api/admin/meals/plates", {}],
  ["/api/movement/deleteMovementFromMovementId"],
  ["/api/admin/cos/updateOrderStatus"],
  ["/api/admin/cos/changeOrderingSettings", {}],
  ["/api/admin/cos/saveDayAndNight", {}],
  ["/api/admin/cos/changeItem", {}],
  ["/api/admin/followUpLowRating", {}],
  ["/api/staff/add", {}],
];
const SCREENS =
  "search-guests add-booking manage-rooms manage-meals add-movement manage-movement movement-info analytics master-table add-guest orders manage-items ordering coupons emails check-logs feedbacks audit-logs manage-staff";
const [what, ticks = ""] = process.argv.slice(2);

const stop = (words) => {
  console.log(`STOPPED: ${words}`);
  process.exit(1);
};
const timeOf = (date) => date.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" });

const read = () =>
  withDatabase(async (db) => {
    const { rows: logins } = await db.query("SELECT * FROM admin");
    const { rows: links } = await db.query("SELECT 1 FROM staff_links WHERE email LIKE '%+stafftest@%'");
    const { rows: added } = await db.query(
      "SELECT author FROM audit_logs WHERE api_call = '/api/staff/add' AND name LIKE '%+stafftest@%' ORDER BY time DESC LIMIT 1"
    );
    const tests = logins.filter(({ email }) => email.includes("+stafftest@"));
    if (tests.length > 1) stop("there is more than one test login.");
    return { logins, test: tests[0], links: links.length, owner: logins.find(({ email }) => email === added[0]?.author) };
  });

const ask = async (path, person, body) => {
  const res = await fetch(`http://localhost:8000${path}`, {
    method: body ? "POST" : "GET",
    headers: { token: tokenFor(person), date: new Date().toISOString().slice(0, 10), "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20 * 1000),
  });
  return { status: res.status, why: res.headers.get("staff-access"), body: await res.json().catch(() => null) };
};
// Does the page open in the staff app, or is this person sent on to another one?
const opens = (page, person) =>
  fetch(`${process.env.STAFF_APP_URL}/admin/${page}`, {
    headers: { cookie: `admin=${tokenFor(person)}` },
    redirect: "manual",
    signal: AbortSignal.timeout(20 * 1000),
  }).then(
    ({ status }) => status === 200,
    () => false
  );

async function look() {
  const { logins, test, links } = await read();
  const owners = logins.filter(({ access }) => access.includes("full")).length;
  if (!test) return console.log(`There is no test login, and ${links} links of one. ${logins.length} logins, ${owners} of them owners.`);
  console.log(`${test.name}: ${test.access.join(", ")}`);
  console.log(test.invited_at ? `Invited at ${timeOf(test.invited_at)}, ${links} link waits.` : `Has a password, last seen at ${timeOf(test.last_seen)}.`);
  const seesAll = test.access.includes("view");
  for (const [tick, path] of DOORS) {
    const { status, why } = await ask(path, test);
    const right = seesAll || test.access.includes(tick) ? !why && status === 200 : !!why;
    console.log(`${right ? "ok   " : "WRONG"}  ${why ? "closed" : "open  "}  ${path}  (${status})`);
  }
  if (!seesAll) return;
  for (const [path, body] of CHANGES) {
    const { status, why } = await ask(path, test, body);
    console.log(`${why === "view-only" ? "ok     refused" : "WRONG  not refused"}  ${path}  (${status})`);
  }
  const pages = SCREENS.split(" ");
  const shut = [];
  for (const page of pages) if (!(await opens(page, test))) shut.push(page);
  console.log(shut.length ? `WRONG  these pages don't open: ${shut.join(", ")}` : `ok     all ${pages.length} pages open`);
}

async function change(path, body) {
  const { test, owner } = await read();
  if (!test) stop("there is no test login.");
  if (!owner) stop("whoever added it has no login any more.");
  const answer = await ask(path, owner, { email: test.email, ...body(test) });
  if (!answer.body?.ok) stop(`the server said no (${answer.status}).`);
}

if (what === "ticks") await change("/api/staff/change", ({ name, access }) => ({ name, access: ticks.split(","), was: { name, access } }));
else if (what === "end") await change("/api/staff/remove", () => ({}));
else if (what !== "look") stop('say "look", "ticks" or "end".');
await look();
console.log("DONE.");
