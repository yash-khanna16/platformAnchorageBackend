// The pages Arrivals and Messages in the staff app. Under /api/admin/messages.
import pool from "../db";
import { lookAfterApproval } from "../service/messages/approval";
import { arrive, forgetPhotos } from "../service/messages/arrivals";
import { keepQuiet, startAgain } from "../service/messages/chats";
import { readMessagesPage, tryText } from "../service/messages/page";
import { findGuest, findMessage, noteMessage, prepareMessage, readArrivalsPage, refuseIfSenseless } from "../service/messages/plan";
import { whatsAppNumber } from "../service/messages/phone";
import { changeSetting } from "../service/messages/settings";
import { lookForDueMessages, sendToGuest } from "../service/messages/send";
import { deleteText, kindOf, saveText, switchText } from "../service/messages/texts";
import { BadInput } from "../service/ordering/errors";
import { answer, text } from "./orderingcontroller";

const bookingOf = (given: any) => text(given?.booking_id, "The booking");
const onOrOff = (given: any): boolean => {
  if (typeof given?.on !== "boolean") throw new BadInput("Please say on or off.");
  return given.on;
};
// The last message of its kind that the page knew of. If there is a newer one by now, it was sent already.
const seenOf = ({ seen }: any): string | null => {
  if (seen === null || (typeof seen === "string" && !Number.isNaN(Date.parse(seen)))) return seen;
  throw new BadInput("Please reload the page.");
};

// ---- Arrivals

// ?day=2026-12-31, without it today.
export const fetchArrivals = answer((req) => {
  const { day } = req.query;
  const at = day ? Date.parse(`${day}T12:00:00+05:30`) : Date.now();
  if (Number.isNaN(at)) throw new BadInput("This is not a day.");
  return readArrivalsPage(at);
});

// Without a kind the one that is next: right after a booking, after Arrived and after a trip.
export const fetchMessage = answer((req) => prepareMessage(bookingOf(req.query), req.query.kind ? kindOf(req.query.kind) : null));

// Through the connected number or by email, now.
export const send = answer((req) => sendToGuest(bookingOf(req.body), kindOf(req.body.kind), seenOf(req.body)));

// Opened in the front desk's own WhatsApp, or skipped.
export const noteByHand = answer(async (req) => {
  const [guest, message] = await Promise.all([findGuest(bookingOf(req.body)), findMessage(kindOf(req.body.kind))]);
  const skipped = req.body.skipped === true;
  if (!skipped) refuseIfSenseless(message, guest);
  await noteMessage(guest, message, skipped ? "skipped" : "by_hand", seenOf(req.body));
  return { ok: true };
});

// The room number goes out now, or is ready to be sent.
export const arrived = answer(async (req) => {
  const done = await arrive(bookingOf(req.body));
  if (done.ok) lookForDueMessages();
  return done;
});

export const askForPhoto = answer(async (req) => {
  await forgetPhotos(bookingOf(req.body));
  lookForDueMessages();
  return { ok: true };
});

// A company's number, or none, is on the booking. The guest's own takes its place.
export const saveNumber = answer(async (req) => {
  const phone = text(req.body?.phone, "The number", 40);
  if (!whatsAppNumber(phone)) throw new BadInput("Please check the number. One from another country needs its + in front.");
  const { rowCount } = await pool.query("UPDATE bookings SET guest_phone = $2 WHERE booking_id = $1", [bookingOf(req.body), phone]);
  if (!rowCount) throw new BadInput("This booking is not there any more. Please reload the page.");
  lookForDueMessages();
  return { ok: true };
});

// "Keep quiet" lasts until the guest leaves, "Start now" ends it.
export const quiet = answer(async (req) => {
  const guest = await findGuest(bookingOf(req.body));
  const number = whatsAppNumber(guest.phone);
  if (!number) throw new BadInput("There is no WhatsApp number on this booking.");
  if (req.body.quiet === true) await keepQuiet(number, guest.checkout);
  else await startAgain(number);
  lookForDueMessages();
  return { ok: true };
});

// ---- Messages

export const fetchTexts = answer(() => readMessagesPage());

export const tryOut = answer((req) => tryText(kindOf(req.body?.kind), req.body, req.body.cases));

export const save = answer(async (req) => {
  const done = await saveText(kindOf(req.body?.kind), req.body);
  if (done.ok) lookAfterApproval();
  return done;
});

export const turn = answer(async (req) => {
  await switchText(kindOf(req.body?.kind), onOrOff(req.body));
  return { ok: true };
});

export const remove = answer(async (req) => {
  await deleteText(kindOf(req.body?.kind));
  return { ok: true };
});

// Our name, number and address, the rules, and whether messages go out by themselves.
export const setting = answer(async (req) => {
  await changeSetting(req.body?.name, req.body?.value);
  lookAfterApproval();
  lookForDueMessages();
  return { ok: true };
});
