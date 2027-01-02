// The guest's side of ordering, under /api/ordering.
//
// The room is in the header `room` and the guest's token in the header `token`. A refusal
// that can happen to any guest (sold out, wrong code, a buffet started) answers 200 with
// `ok: false` and a `reason`. 400 means the request itself is broken, 500 that we failed.
import { NextFunction, Request, Response } from "express";
import pool from "../db";
import { whoEats } from "../service/meals/buffet";
import { openLink, stayToRate } from "../service/messages/link";
import { arriveWithId, checkIn, namePhoto, Place, whoIsWaiting } from "../service/ordering/checkin";
import { BadInput } from "../service/ordering/errors";
import { confirmByCode, confirmByNumber, currentStay, sendCode, Stay } from "../service/ordering/guest";
import { changeItem } from "../service/ordering/items";
import { readMenu } from "../service/ordering/menu";
import { checkItems, checkKind, placeOrder, rateOrder, readCart, readMyStay, readOrders } from "../service/ordering/order";
import { placeRequest, readRefused } from "../service/ordering/requests";
import { changeOrderingSettings, getOrderingSettings, saveOrderingSettings } from "../service/ordering/settings";
import { weatherNow } from "../service/ordering/weather";

type Handler = (req: Request, res: Response) => Promise<unknown>;

export const answer = (work: Handler) => async (req: Request, res: Response, _next: NextFunction) => {
  try {
    res.status(200).send(await work(req, res));
  } catch (error) {
    if (error instanceof BadInput) return res.status(400).send({ message: error.message });
    console.error(`${req.method} ${req.baseUrl}${req.path} failed:`, error);
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};

export function text(value: unknown, what: string, max = 200): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new BadInput(`${what} is missing.`);
  return value.trim();
}
export const roomOf = (req: Request) => text(req.headers.room ?? req.body?.room, "The room", 40);
const digitsOf = (value: unknown, count: number) => {
  const digits = typeof value === "string" ? value.trim() : "";
  if (!new RegExp(`^\\d{${count}}$`).test(digits)) throw new BadInput(`Enter all ${count} digits.`);
  return digits;
};

// For answers that belong to one guest.
const forGuest = (work: (stay: Stay, req: Request) => Promise<object>) =>
  answer(async (req) => {
    const stay = await currentStay(req.headers.token, roomOf(req));
    return stay ? work(stay, req) : { ok: false, reason: "confirm" };
  });

export const menu = answer(async (req) => {
  const room = roomOf(req);
  return readMenu(await currentStay(req.headers.token, room));
});

// For the staff app, also before anybody has signed in.
export const snow = answer(async () => weatherNow(await getOrderingSettings()));

export const cart = answer((req) => readCart(req.headers.token, roomOf(req), checkKind(req.body?.kind), checkItems(req.body?.items)));

// What every order brings along. `expect` is the total the button said, `key` stays the same when it is sent twice.
function orderOf(req: Request) {
  if (!Number.isInteger(req.body?.expect)) throw new BadInput("The total is missing.");
  const note = req.body?.note ?? "";
  if (typeof note !== "string" || note.length > 500) throw new BadInput("The note is too long.");
  return { room: roomOf(req), key: text(req.body?.key, "The order key", 80), note: note.trim(), expect: req.body.expect as number };
}

export const order = answer(async (req) => {
  const items = checkItems(req.body?.items);
  if (items.length === 0) throw new BadInput("The cart is empty.");
  return placeOrder(req.headers.token, { ...orderOf(req), kind: checkKind(req.body?.kind), items });
});

// `at` is when the guest wants it, in ms. Null means as soon as possible.
export const request = answer(async (req) => {
  const { qty = 1, choice = null, at = null } = req.body ?? {};
  if (!Number.isInteger(qty) || qty < 1 || qty > 20) throw new BadInput("You can ask for up to 20.");
  if (at !== null && !Number.isSafeInteger(at)) throw new BadInput("The time is not right.");
  return placeRequest(req.headers.token, {
    ...orderOf(req),
    service: text(req.body?.service, "The service", 80),
    qty,
    choice: choice === null ? null : text(choice, "The choice"),
    at,
  });
});

export const confirm = answer((req) => confirmByNumber(roomOf(req), digitsOf(req.body?.digits, 4), req.body?.who));
export const code = answer((req) => sendCode(roomOf(req), text(req.body?.email, "The email")));
export const checkCode = answer((req) => confirmByCode(roomOf(req), text(req.body?.email, "The email"), digitsOf(req.body?.code, 6), req.body?.who));

// `left`: how long the stay goes on, in ms, so that an open page can put everything of it away in time.
// Not the hour of check-out, because the clock of a phone can be wrong.
export const orders = forGuest(async (stay) => {
  const [orders, refused] = await Promise.all([readOrders(stay), readRefused(stay)]);
  return { ok: true, orders, refused, left: new Date(stay.checkout).getTime() - Date.now() };
});
export const myStay = forGuest(async (stay) => ({ ok: true, ...(await readMyStay(stay)) }));
export const rate = forGuest(async (stay, req) => {
  const stars = req.body?.stars;
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new BadInput("Choose 1 to 5 stars.");
  return rateOrder(stay, String(req.body?.order ?? ""), stars);
});

// ---- Online check-in

// The same code stands at the front desk and at the buffet, so the answer also says who can eat now.
export const waiting = answer(async (req) => {
  const room = roomOf(req);
  const eating = await whoEats(room).catch((error) => {
    console.error("The meals could not be read. Check-in goes on without them:", error);
    return null;
  });
  return { ...(await whoIsWaiting(room)), eating };
});
const byRoom = (req: Request): Place => ({ room: roomOf(req) });
const photoAt = (place: (req: Request) => Place) => answer((req) => {
  const type = text(req.body?.type, "The kind of file");
  if (!/^[a-z0-9]{2,5}$/.test(type)) throw new BadInput("This kind of file can't be used.");
  return namePhoto(place(req), text(req.body?.person, "The guest"), type);
});
export const photo = photoAt(byRoom);
export const checkin = answer((req) => {
  const { person, front, back, email, signIn } = req.body ?? {};
  const typed = email ? text(email, "The email").toLowerCase() : null;
  if (typed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed)) throw new BadInput("Enter the whole email address.");
  if (!front) return arriveWithId(roomOf(req), text(person, "The guest"), typed);
  return checkIn(byRoom(req), {
    person: text(person, "The guest"),
    front: text(front, "The photo"),
    back: back ? text(back, "The photo of the back") : null,
    email: typed,
    signIn: signIn === true,
  });
});

// ---- The personal link in a message. Before the arrival it is a check-in without the room and the email.

const codeIn = (req: Request) => text(req.body?.code, "The link", 40);
const byLink = (req: Request): Place => ({ code: codeIn(req) });
export const link = answer((req) => openLink(codeIn(req)));
export const linkFeedback = answer((req) => stayToRate(codeIn(req)));
export const linkPhoto = photoAt(byLink);
export const linkCheckin = answer((req) => {
  const { person, front, back } = req.body ?? {};
  return checkIn(byLink(req), {
    person: text(person, "The guest"),
    front: text(front, "The photo"),
    back: back ? text(back, "The photo of the back") : null,
    email: null,
    signIn: false,
  });
});

// ---- For staff, under /api/admin/cos

export const fetchOrderingSettings = answer(() => getOrderingSettings());
export const putOrderingSettings = answer((req) => saveOrderingSettings(req.body));
export const patchOrderingSettings = answer((req) => changeOrderingSettings(req.body));
export const patchItem = answer((req) => changeItem(req.body));
export const saveDayAndNight = answer(async (req) => {
  const { item_id, day_and_night } = req.body ?? {};
  if (typeof item_id !== "string" || typeof day_and_night !== "boolean") throw new BadInput("The item is missing.");
  const { rowCount } = await pool.query("UPDATE items SET day_and_night = $1 WHERE item_id = $2", [day_and_night, item_id]);
  if (rowCount === 0) throw new BadInput("This item is not there any more.");
  return { item_id, day_and_night };
});
