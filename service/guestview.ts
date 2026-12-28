// What the public guest endpoints may return.
//
// These endpoints answer to anyone who knows a room number, an email or a
// booking id, so they must never carry phone numbers, ID numbers, document
// links or staff remarks. Add a field here only if a guest screen needs it.

const pick = (row: any, fields: string[]) =>
  Object.fromEntries(fields.filter((field) => row && field in row).map((field) => [field, row[field]]));

// Login on the ordering app: match the email, then keep the stay details.
export const roomLoginView = (rows: any[]) =>
  rows.map((row) => pick(row, ["booking_id", "room", "checkin", "checkout", "guest_email"]));

// Self check-in: the guest picks their own name for the room they typed in.
export const checkInView = (rows: any[]) =>
  rows.map((row) => pick(row, ["booking_id", "room", "checkin", "checkout", "guest_email", "name", "rank", "company"]));

// Menu: company decides whether the included meals are shown.
export const guestCompanyView = (row: any) => (row ? pick(row, ["company"]) : row);

// Account page header.
export const bookingContactView = (row: any) => (row ? pick(row, ["name", "email"]) : row);
