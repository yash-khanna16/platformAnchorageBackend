// Smoke test for the two bookings charts in Analytics, on the settings and the database of a
// running backend. Read-only. It asks the code directly instead of the web address, because every
// web request for a chart is written to the audit log.
//
//   node scripts/smoke-analytics.mjs

import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const charts = require("../dist/service/analyticsservice.js");
const { letters } = require("../dist/service/companynames.js");

let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${detail})`}`);
};
const sum = (rows, key) => rows.reduce((total, row) => total + Number(row[key]), 0);

// Today in India, which is what the database goes by.
const [year, month, day] = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10).split("-").map(Number);
const quarter = Math.ceil(month / 3);
const pad = (number) => String(number).padStart(2, "0");

const asks = [
  ["month", pad(month), () => charts.fetchRoomsBookedPerDay(year, month), () => charts.fetchAverageCompanyBookingForMonthandYear(year, month)],
  ["quarter", pad(quarter * 3 - 2), () => charts.fetchRoomsBookedPerDayQuarter(`${year}`, `${quarter}`), () => charts.fetchAverageCompanyBookingForQuarterandYear(`${year}`, `${quarter}`)],
  ["year", "01", () => charts.fetchRoomsBookedPerDayYear(`${year}`), () => charts.fetchAverageCompanyBookingForYear(`${year}`)],
];
for (const [name, firstMonth, getDays, getCompanies] of asks) {
  try {
    const [days, companies] = [await getDays(), await getCompanies()];
    const first = `${year}-${firstMonth}-01T00:00:00`, last = `${year}-${pad(month)}-${pad(day)}T00:00:00`;
    check(`${name}: the days run from the 1st to today`, days[0]?.booking_date === first && days.at(-1)?.booking_date === last, `${days[0]?.booking_date} to ${days.at(-1)?.booking_date}`);
    check(`${name}: both charts count the same nights`, sum(days, "rooms_booked") === sum(companies, "nights"), `${sum(days, "rooms_booked")} and ${sum(companies, "nights")}`);
    const names = companies.map((row) => letters(row.company));
    check(`${name}: every company is there once`, new Set(names).size === names.length, names.filter((x, i) => names.indexOf(x) !== i).join(", "));
    console.log(`      ${companies.length} companies, ${sum(companies, "bookings")} bookings, ${sum(companies, "nights")} nights`);
  } catch (error) {
    check(`${name}: the charts load`, false, error.message);
  }
}

console.log(failed ? `\n${failed} check(s) failed. Do not swap this container in.` : "\nAll good.");
process.exit(failed ? 1 : 0);
