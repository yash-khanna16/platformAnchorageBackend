// What the public guest endpoints may return.
//
// These endpoints answer to anyone who knows a room number, an email or a
// booking id, so they must never carry phone numbers, ID numbers, document
// links or staff remarks. Add a field here only if a guest screen needs it.

const pick = (row: any, fields: string[]) =>
  Object.fromEntries(fields.filter((field) => row && field in row).map((field) => [field, row[field]]));

// Self check-in: the guest picks their own name for the room they typed in.
export const checkInView = (rows: any[]) =>
  rows.map((row) => pick(row, ["booking_id", "room", "checkin", "checkout", "guest_email", "name", "rank", "company"]));

