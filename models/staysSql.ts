import { guestCompany, guestName } from "./guestDetailsSql";

// The days a chart covers: $3 months from month $2 of year $1 on, up to today. The first day is
// always one of them, because the clock of the computer that asks can be a little ahead.
const chart = `
  SELECT first_day,
    LEAST((first_day + make_interval(months => $3::int))::date - 1, GREATEST(current_date, first_day)) AS last_day
  FROM (SELECT make_date($1::int, $2::int, 1) AS first_day) starts`;

// Without a time zone, so that every screen shows the same day.
export const chartDays = `
  SELECT to_char(day, 'YYYY-MM-DD"T"HH24:MI:SS') AS day
  FROM (${chart}) chart CROSS JOIN generate_series(first_day, last_day, interval '1 day') day
  ORDER BY day`;

// Every booking from those days on, and the days it takes up. Day 0 is the first day of the chart.
//
// Coming before 8 am takes the night before as well. The day of leaving counts as nothing before
// 12 noon, as a half from then on, and as a whole day from 6 pm.
//
// Changing rooms closes a booking at that very moment and opens a new one (see editBookingData in
// guestservice.ts). The guest has not left, so the closed booking counts up to where the new one
// begins. It is the only kind with seconds in its check-out: the forms save whole minutes.
export const chartBookings = `
  SELECT booking_id, guest, guest_email, company, room, checkin, checkout, changed_room,
    (checkin - interval '8 hours')::date - first_day AS first,
    CASE WHEN changed_room THEN (checkout - interval '8 hours')::date - 1 ELSE checkout::date END - first_day AS last,
    CASE WHEN changed_room OR checkout::time >= '18:00' THEN 1 WHEN checkout::time >= '12:00' THEN 0.5 ELSE 0 END::float AS last_counts
  FROM (${chart}) chart
  JOIN (
    SELECT b.booking_id, b.room, b.checkin, b.checkout, b.guest_email,
      EXTRACT(SECOND FROM b.checkout) > 0 AS changed_room,
      ${guestName("b", "g")} AS guest, ${guestCompany("b", "g")} AS company
    FROM (
      SELECT booking_id, room, checkin, checkout, guest_email, guest_name, guest_company FROM bookings
      UNION ALL
      SELECT booking_id, room, checkin, checkout, guest_email, guest_name, guest_company FROM logs
    ) b
    LEFT JOIN guests g ON g.email = b.guest_email
  ) b ON checkout >= first_day - 2
  ORDER BY checkout, checkin, booking_id`;
