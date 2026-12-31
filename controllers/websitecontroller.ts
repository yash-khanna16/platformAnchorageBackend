// The website's side is under /api/site, the desk's under /api/admin/website.
//
// A refusal that can happen to any guest (just taken, new price, too many tries) answers 200 with
// `ok: false` and a `reason`. 400 means the request itself is broken, 500 that we failed.
import type { Request } from "express";
import { answer } from "./orderingcontroller";
import { readCompanies, removeCompany, saveCompany } from "../service/brand";
import { BadInput } from "../service/ordering/errors";
import { isRealEmail } from "../service/ordering/mail";
import { book, cancelAsDesk, cancelAsGuest, findBooking, listBookings, NewBooking, openBooking } from "../service/website/bookings";
import { readCars } from "../service/website/cars";
import { checkEmail } from "../service/website/codes";
import { addCustomer, listCustomers, moveCustomer, NewCustomer, State, STATES, stopCustomer } from "../service/website/customers";
import { addDays, arrivals, dayOf, isDay, nightsBetween, shortDay, tonight } from "../service/website/days";
import { House, readHouse, RoomType } from "../service/website/house";
import { visitorOf, waitFor } from "../service/website/limits";
import { saveRequest } from "../service/website/requests";
import { readStock, search, start } from "../service/website/rooms";
import { readForStaff, readSettings, saveSettings, switchWebsite as switchOnOrOff } from "../service/website/settings";
import { sourceOf } from "../service/website/source";

// ---- What is typed

function text(value: unknown, message: string, least = 1, most = 100): string {
  const clean = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (clean.length < least || clean.length > most) throw new BadInput(message);
  return clean;
}
const optional = (value: unknown, message: string, most: number) => (value ? text(value, message, 1, most) : null);

// With its line breaks.
function longText(value: unknown, most: number): string | null {
  const long = typeof value === "string" ? value.trim() : "";
  if (long.length > most) throw new BadInput("Please write a shorter message.");
  return long || null;
}

function whole(value: unknown, least: number, most: number, message: string): number {
  const number = typeof value === "string" && /^\d{1,4}$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(number) || (number as number) < least || (number as number) > most) throw new BadInput(message);
  return number as number;
}

const RELOAD = "Something is missing. Please reload the page.";
function idOf(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) throw new BadInput(RELOAD);
  return value.toLowerCase();
}

// With the country code, such as "+919876543210".
function phoneOf(value: unknown): string {
  const phone = typeof value === "string" ? value.replace(/[\s().-]/g, "") : "";
  if (!(phone.startsWith("+91") ? /^\+91[6-9]\d{9}$/ : /^\+[1-9]\d{7,14}$/).test(phone)) throw new BadInput("Please check the mobile number.");
  return phone;
}

function emailOf(value: unknown): string {
  const email = text(value, "Please check the email address.", 5, 120).toLowerCase();
  // With a comma or a bracket in it, the code would go to another address than the one we keep.
  if (!isRealEmail(email) || /[,;:<>()[\]"\\]/.test(email)) throw new BadInput("Please check the email address.");
  return email;
}

function stayOf(from: unknown, to: unknown, { times, limits }: House, now: number): { from: string; to: string } {
  if (!isDay(from) || !isDay(to)) throw new BadInput("Please choose your dates.");
  if (from < tonight(now, times)) throw new BadInput("This check-in day is over. Please choose your dates again.");
  if (from > addDays(dayOf(now), limits.daysAhead)) throw new BadInput(`You can book up to ${limits.daysAhead} days ahead.`);
  if (to <= from) throw new BadInput("Check-out has to be after check-in.");
  if (nightsBetween(from, to) > limits.nights) throw new BadInput(`Online you can book up to ${limits.nights} nights. For longer, please call us.`);
  return { from, to };
}

const roomsOf = (value: unknown, { limits }: House) =>
  whole(value, 1, limits.rooms, `Online you can book up to ${limits.rooms} rooms. For more, please call us.`);
const guestsOf = (value: unknown) => whole(value, 1, 30, "Please choose how many guests are coming.");

function typeOf(value: unknown, { types }: House): RoomType {
  const type = types.find(({ id }) => id === value);
  if (!type) throw new BadInput(RELOAD);
  return type;
}

function arrivalOf(value: unknown, from: string, { times }: House): string | null {
  if (value === "24") return `after midnight, in the early hours of ${shortDay(addDays(from, 1))}`;
  return arrivals(times).find(({ id }) => id === value)?.text ?? null;
}

async function pickUpOf(value: unknown, house: House): Promise<NewBooking["pickUp"]> {
  if (!value) return null;
  const car = (await readCars(house)).find(({ pickUp }) => pickUp === value);
  if (!car) throw new BadInput("This pick-up is not offered any more. Please choose again, or call us.");
  return { name: car.pickUp as string, price: car.price, note: car.note };
}

// Without the words beside the box nobody could show later what the guest agreed to, so then it counts for nothing.
function offersOf({ offers, offersText }: any): Pick<NewBooking, "offers" | "offersText"> {
  const words = typeof offersText === "string" ? offersText.trim() : "";
  return ["left", "yes", "no"].includes(offers) && words && words.length <= 200 ? { offers, offersText: words } : { offers: null, offersText: null };
}

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;

async function bookingOf(body: any, house: House, now: number): Promise<NewBooking> {
  const stay = stayOf(body?.from, body?.to, house, now);
  const type = typeOf(body.type, house);
  const rooms = roomsOf(body.rooms, house);
  const guests = guestsOf(body.guests);
  if (guests > type.takes * rooms) throw new BadInput(`The ${type.name} room takes up to ${type.takes} guests.`);
  if (guests < rooms) throw new BadInput("Please choose fewer rooms, or more guests.");
  const company = optional(body.company, "Please check the company name.", 120);
  const gstin = company && text(body.gstin, "A GST number has 15 letters and digits.", 15, 20).replace(/ /g, "").toUpperCase();
  if (gstin && !GSTIN.test(gstin)) throw new BadInput("A GST number has 15 letters and digits.");
  if (body.plan !== "room" && body.plan !== "breakfast") throw new BadInput(RELOAD);
  return {
    ...stay, rooms, guests, company, gstin,
    type: type.id,
    id: idOf(body.id),
    plan: body.plan,
    name: text(body.name, "Please enter your name.", 2, 80),
    phone: phoneOf(body.phone),
    email: emailOf(body.email),
    arrival: arrivalOf(body.arrival, stay.from, house),
    pickUp: await pickUpOf(body.pickUp, house),
    ...offersOf(body),
    source: sourceOf(body.source),
    expect: whole(body.expect, 1, 1e8, RELOAD),
    unchecked: false,
  };
}

function digitsOf(value: unknown): string {
  if (!value) return "";
  if (typeof value !== "string" || !/^\d{6}$/.test(value)) throw new BadInput("The code has 6 digits.");
  return value;
}

const codeOf = (value: unknown) => text(value, "The code has 5 letters and digits.", 5, 10).toUpperCase();
const keyOf = (value: unknown) => text(value, RELOAD, 10, 60);

// ---- For guests

const limited = async (what: string, most: number, minutes: number, req: Request, work: () => Promise<object>) => {
  const wait = waitFor(what, visitorOf(req), most, minutes);
  return wait ? { ok: false, reason: "wait", minutes: wait } : work();
};

export const siteStart = answer(async () => {
  const without = (what: string) => (error: Error) => {
    console.error(`The website does without the ${what}:`, error);
    return [];
  };
  const companies = readCompanies().catch(without("companies"));
  const stock = await readStock();
  return { ...start(stock), cars: await readCars(stock.house).catch(without("cars")), companies: (await companies).map(({ name, logo }) => ({ name, logo })) };
});

export const siteRooms = answer(async ({ query }) => {
  const stock = await readStock();
  const { from, to } = stayOf(query.from, query.to, stock.house, stock.now);
  return search(stock, { from, to, guests: guestsOf(query.guests), rooms: roomsOf(query.rooms ?? 1, stock.house) });
});

export const siteBook = answer(async (req) => {
  const now = Date.now();
  const input = await bookingOf(req.body, await readHouse(), now);
  if ((await readSettings()).code) {
    const email = await checkEmail(input, { visit: idOf(req.body.visit), typed: digitsOf(req.body.code), visitor: visitorOf(req) }, now);
    if ("ok" in email) return email;
    input.unchecked = email.unchecked;
  }
  return limited("book", 10, 60, req, () => book(input, now));
});

export const siteBooking = answer(({ body }) => openBooking(codeOf(body?.code), keyOf(body?.key)));
export const siteCancel = answer(({ body }) => cancelAsGuest(codeOf(body?.code), keyOf(body?.key)));

export const siteFind = answer((req) => {
  const code = codeOf(req.body?.code);
  const phone = text(req.body?.phone, "Please enter your mobile number.", 6, 30);
  return limited("find", 10, 15, req, () => findBooking(code, phone));
});

export const siteRequest = answer((req) => {
  const { id, topic, name, company, phone, rooms, message, source } = req.body ?? {};
  if (topic !== "company" && topic !== "software") throw new BadInput(RELOAD);
  const request = {
    id: idOf(id), topic,
    name: text(name, "Please enter your name.", 2, 80),
    company: text(company, topic === "software" ? "Please enter the name and city." : "Please enter your company.", 1, 120),
    phone: phoneOf(phone),
    rooms: rooms ? whole(rooms, 1, 999, "Please enter how many rooms you have.") : null,
    message: longText(message, 1000),
    source: sourceOf(source),
  } as const;
  return limited("request", 5, 60, req, () => saveRequest(request));
});

// ---- For the desk

export const fetchWebsiteBookings = answer(() => listBookings());
export const fetchWebsiteSettings = answer(() => readForStaff());
export const saveWebsiteSettings = answer((req) => saveSettings(req.body));
export const switchWebsite = answer((req) => switchOnOrOff(req.body ?? {}));
export const fetchCompanies = answer(() => readCompanies());
export const changeCompany = answer((req) => saveCompany(req.body ?? {}));
export const dropCompany = answer((req) => removeCompany(req.body?.id));

export const fetchCustomers = answer(() => listCustomers());
export const newCustomer = answer(async ({ body }) => {
  await addCustomer(customerOf(body ?? {}));
  return listCustomers();
});
export const nextCustomer = answer(async ({ body }) => {
  if (!STATES.includes(body?.state)) throw new BadInput(RELOAD);
  await moveCustomer(idOf(body.id), body.state as State, optional(body.reason, "Please write a shorter reason.", 120));
  return listCustomers();
});
export const dropCustomer = answer(async ({ body }) => {
  await stopCustomer(idOf(body?.id));
  return listCustomers();
});

// Typed in by the desk, so an office number is fine too. One of the two ways to reach them has to be there.
function customerOf({ id, kind, name, company, phone, email, found, about }: any): NewCustomer {
  if (kind !== "company" && kind !== "demo") throw new BadInput(RELOAD);
  if (!phone && !email) throw new BadInput("Enter the phone number or the email.");
  return {
    id: idOf(id), kind,
    name: text(name, "Enter the name.", 2, 120),
    company: optional(company, "The company name is too long.", 120),
    phone: phone ? deskPhoneOf(phone) : null,
    email: email ? emailOf(email) : null,
    found: optional(found, RELOAD, 60),
    about: longText(about, 500) ?? "",
  };
}

// "98765 43210" and "09876543210" become "+919876543210", like the numbers from the website.
function deskPhoneOf(value: unknown): string {
  const phone = text(value, "Check the phone number.", 6, 30);
  const digits = phone.replace(/\D/g, "");
  if (/[^\d\s()+/.-]/.test(phone) || digits.length < 6 || digits.length > 15) throw new BadInput("Check the phone number.");
  const mobile = /^(?:0|91)?([6-9]\d{9})$/.exec(digits);
  return mobile ? `+91${mobile[1]}` : phone;
}

export const cancelWebsiteBooking = answer(async ({ headers }) => {
  await cancelAsDesk(codeOf(headers.bookingcode));
  return listBookings();
});
