// The pages Arrivals and Messages in the staff app. Under /api/admin/messages.
import type { Response } from "express";
import pool from "../db";
import { lookAfterApproval } from "../service/messages/approval";
import { arrive, forgetPhotos } from "../service/messages/arrivals";
import { keepQuiet, startAgain } from "../service/messages/chats";
import { messagesOf, readArrivalsPage, whatWaits } from "../service/messages/desk";
import { about } from "../service/messages/originals";
import { readMessagesPage, tryText } from "../service/messages/page";
import { problemWithNumber, whatsAppNumber } from "../service/messages/phone";
import { findGuest, findMessage, noteMessage, prepareMessage, refuseIfSenseless } from "../service/messages/plan";
import { changeSetting } from "../service/messages/settings";
import { lookForDueMessages, sendToGuest } from "../service/messages/send";
import { deleteText, kindOf, saveText, switchText } from "../service/messages/texts";
import { BadInput } from "../service/ordering/errors";
import { may } from "../service/staff/access";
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

// Whoever plans the trips and sees no bookings sends only what is about the car.
const onlyCars = (res: Response) => !may(res.locals.staff, "bookings");
async function kindFor(given: unknown, res: Response): Promise<string> {
  const kind = kindOf(given);
  if (onlyCars(res) && !about((await findMessage(kind)).at).car) throw new BadInput("You don't have access to this message.");
  return kind;
}

// ---- On every page

export const fetchWaiting = answer(async (_req, res) => {
  const sees = { bookings: !onlyCars(res), transport: may(res.locals.staff, "transport") };
  return (await whatWaits()).filter(({ what, about_car }) => (what === "driver" ? sees.transport : sees.bookings || about_car));
});

export const checkNumber = answer(async (req) => ({ problem: await problemWithNumber(String(req.query.phone ?? "").slice(0, 60)) }));

// ---- Arrivals

// ?day=2026-12-31, without it today.
export const fetchArrivals = answer((req) => {
  const { day } = req.query;
  const at = day ? Date.parse(`${day}T12:00:00+05:30`) : Date.now();
  if (Number.isNaN(at)) throw new BadInput("This is not a day.");
  return readArrivalsPage(at);
});

export const fetchGuest = answer((req) => messagesOf(bookingOf(req.query)));

// Without a kind the one that is next: right after a booking and after Arrived. After a trip (?car=1) the
// next one about the car.
export const fetchMessage = answer(async (req, res) =>
  prepareMessage(bookingOf(req.query), req.query.kind ? await kindFor(req.query.kind, res) : null, req.query.car === "1" || onlyCars(res))
);

// Through the connected number or by email, now.
export const send = answer(async (req, res) => sendToGuest(bookingOf(req.body), await kindFor(req.body.kind, res), seenOf(req.body)));

// Opened in the front desk's own WhatsApp, or skipped.
export const noteByHand = answer(async (req, res) => {
  const [guest, message] = await Promise.all([findGuest(bookingOf(req.body)), findMessage(await kindFor(req.body.kind, res))]);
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
