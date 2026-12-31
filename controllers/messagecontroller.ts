// The page Arrivals in the staff app, and the messages to guests. Under /api/admin/messages.
import pool from "../db";
import { arrive, forgetPhotos } from "../service/messages/arrivals";
import { setQuiet } from "../service/messages/chats";
import { findGuest, noteMessage, prepareMessage, readArrivalsPage } from "../service/messages/plan";
import { whatsAppNumber } from "../service/messages/phone";
import { sendByItself } from "../service/messages/settings";
import { lookForDueMessages, sendToGuest } from "../service/messages/send";
import { isKind } from "../service/messages/texts";
import { isConnected } from "../service/messages/whatsapp";
import { BadInput } from "../service/ordering/errors";
import { answer, text } from "./orderingcontroller";

const bookingOf = (given: any) => text(given?.booking_id, "The booking");
const kindOf = (given: any) => {
  if (!isKind(given?.kind)) throw new BadInput("This message is not known.");
  return given.kind;
};

// ?day=2026-12-31, without it today.
export const fetchArrivals = answer((req) => {
  const { day } = req.query;
  const at = day ? Date.parse(`${day}T12:00:00+05:30`) : Date.now();
  if (Number.isNaN(at)) throw new BadInput("This is not a day.");
  return readArrivalsPage(at);
});

// The guest gets the room number. Without a connected number the page shows it, to send it by hand.
export const arrived = answer(async (req) => {
  const done = await arrive(bookingOf(req.body));
  if (done.ok) lookForDueMessages();
  return done;
});

export const askForPhoto = answer(async (req) => {
  const booking_id = bookingOf(req.body);
  await forgetPhotos(booking_id);
  return isConnected ? sendToGuest(booking_id, "again") : { ok: true };
});

// A company's number, or none, is on the booking. The guest's own takes its place.
export const saveNumber = answer(async (req) => {
  const phone = text(req.body?.phone, "The number", 40);
  if (!whatsAppNumber(phone)) throw new BadInput("Please check the number. One from another country needs its + in front.");
  const { rowCount } = await pool.query("UPDATE bookings SET guest_phone = $2 WHERE booking_id = $1", [bookingOf(req.body), phone]);
  if (!rowCount) throw new BadInput("This booking is not there any more. Please reload the page.");
  return { ok: true };
});

export const fetchMessage = answer((req) => prepareMessage(bookingOf(req.query), kindOf(req.query)));

// Through the connected number, now.
export const send = answer((req) => sendToGuest(bookingOf(req.body), kindOf(req.body)));

// The switch above the list: what has a time goes out without a tap.
export const byItself = answer(async (req) => {
  if (typeof req.body?.on !== "boolean") throw new BadInput("Please say on or off.");
  await sendByItself(req.body.on);
  lookForDueMessages();
  return { ok: true };
});

// "Keep quiet" lasts until the guest leaves, "Start now" ends it.
export const quiet = answer(async (req) => {
  const guest = await findGuest(bookingOf(req.body));
  const number = whatsAppNumber(guest.phone);
  if (!number) throw new BadInput("There is no WhatsApp number on this booking.");
  await setQuiet(number, req.body?.quiet === true ? guest.checkout : null);
  lookForDueMessages();
  return { ok: true };
});

// Opened in the front desk's own WhatsApp, or skipped.
export const noteByHand = answer(async (req) => {
  const { skipped } = req.body ?? {};
  await noteMessage(await findGuest(bookingOf(req.body)), kindOf(req.body), skipped === true ? "skipped" : "by_hand");
  return { ok: true };
});
