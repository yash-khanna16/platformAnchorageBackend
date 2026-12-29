// Smoke test for staff logins on a running backend. Read-only, and it names nobody.
//
//   node scripts/smoke-staff.mjs http://localhost:8001

import { guestToken, readLogins, tokenFor } from "./check-login.mjs";

const base = process.argv[2] ?? "http://localhost:8000";
let failed = 0;

const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${detail})`}`);
};
const ask = async (path, token, body) => {
  const res = await fetch(base + path, {
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    headers: { "Content-Type": "application/json", ...(token ? { token } : {}) },
    signal: AbortSignal.timeout(20 * 1000),
  });
  return { status: res.status, why: res.headers.get("staff-access"), body: await res.json().catch(() => null) };
};

check("the address of the staff app is known, for links in emails", /^https:\/\/[^/]+$/.test(process.env.STAFF_APP_URL ?? ""), "STAFF_APP_URL is missing or has more than the address");

const logins = await readLogins();
const full = logins.filter(({ access }) => access.includes("full"));
const main = full.filter(({ access }) => access.includes("main"));
const locked = logins.filter(({ access }) => access.length === 0);
check(`everybody with a login can open something (${logins.length} logins, ${full.length} of them owners with full access)`, full.length > 0 && locked.length === 0, `${locked.length} can't open anything`);
check("one owner is the main one, whom nobody can change or remove", main.length === 1, `there are ${main.length}`);

for (const [who, token] of [["nobody", undefined], ["a guest", guestToken()], ["somebody without a login", tokenFor({ email: "release-check", role: "superadmin" })]]) {
  const res = await ask("/api/staff/me", token);
  check(`${who} is refused`, res.status === 401 && res.why === "signed-out", `got ${res.status}`);
}
for (const [n, owner] of full.entries()) {
  const people = await ask("/api/staff/people", tokenFor(owner));
  check(`owner ${n + 1} of ${full.length} is let in and sees the staff`, people.status === 200 && people.body?.length === logins.length, `got ${people.status}`);
}

const caretakers = await ask("/api/staff/caretakers", tokenFor(full[0]));
check("the owners see the caretakers", Array.isArray(caretakers.body), `got ${caretakers.status}: has the database script run?`);
const meals = await ask("/api/meals/today");
check("the meal list opens only with a caretaker's link", meals.status === 401 && meals.why === "signed-out", `got ${meals.status}`);

const other = logins.find(({ access }) => access.includes("bookings"));
if (other) {
  const [guests, people] = [await ask("/api/admin/searchAllGuest", tokenFor(other)), await ask("/api/staff/people", tokenFor(other))];
  check("somebody with selected pages opens those and nothing else", guests.status === 200 && people.status === 403, `got ${guests.status} and ${people.status}`);
}

const viewer = logins.find(({ access }) => access.includes("view"));
if (viewer) {
  const [people, adding] = [await ask("/api/staff/people", tokenFor(viewer)), await ask("/api/staff/add", tokenFor(viewer), {})];
  check("somebody with View only sees everything and changes nothing", people.status === 200 && adding.why === "view-only", `got ${people.status} and ${adding.status}`);
}

console.log(failed ? `\n${failed} check(s) failed. Do not swap this container in.` : "\nAll good.");
process.exit(failed ? 1 : 0);
