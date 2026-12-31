// The booking confirmation, by email. It goes out as soon as the address is known: typed in with the
// booking, filled in later, or sent by the guest in WhatsApp.
import pool from "../../db";
import { fullName } from "../ordering/guest";
import { isRealEmail, sendConfirmationEmail, whyNotSent } from "../ordering/mail";
import { arrivalOf } from "./arrivals";
import { messageSettings } from "./settings";

// Never throws: the booking is saved in any case. Once for every address.
export async function confirmBooking(booking_id: string) {
  try {
    const guest = await arrivalOf(booking_id);
    if (!guest || !isRealEmail(guest.email) || guest.checkin.getTime() < Date.now()) return;
    const { rowCount } = await pool.query(
      `INSERT INTO messages (booking_id, kind, state, details) VALUES ($1, 'confirmation', 'sent', $2)
       ON CONFLICT (booking_id, kind) DO UPDATE SET details = excluded.details, at = now() WHERE messages.details <> excluded.details`,
      [booking_id, guest.email.toLowerCase()]
    );
    if (!rowCount) return;
    const { name: house, number, address, map } = await messageSettings();
    await sendConfirmationEmail(guest.email, { name: fullName(guest) || "Guest", from: guest.checkin.getTime(), to: guest.checkout.getTime(), house, number, address, map });
  } catch (error) {
    console.error("A booking confirmation did not go out:", whyNotSent(error));
  }
}
