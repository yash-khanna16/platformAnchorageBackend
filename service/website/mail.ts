// What the emails about website bookings and requests say.
import pool from "../../db";
import { esc, isRealEmail, stayMail } from "../ordering/mail";
import { Booking, readById } from "./bookings";
import { clock, count, longDay, range } from "./days";
import { House, readHouse, whoSleeps } from "./house";
import { alarm, big, button, code, facts, Fact, foot, link, p, page, plain, title } from "./letterpaper";
import { Kind, sendDueEmails } from "./outbox";
import { foundText } from "./source";

// "+91 8287340468" is easier to read as "82873 40468".
const phoneText = (phone: string) => phone.replace(/^\+91\s*(\d{5})\s*(\d{5})$/, "$1 $2");
const phoneLink = (phone: string) => link(`tel:${phone.replace(/[^\d+]/g, "")}`, esc(phoneText(phone)));
// Everything after # stays on the guest's own device, so the key is in no log.
const toBooking = ({ website }: House, { code, key }: Booking) => `${website}/booking?utm_source=booking_email&utm_medium=email#${code}.${key}`;

const rupees = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;
const days = ({ from, to }: Booking) => range(from, to);
const room = ({ typeName, rooms }: Booking) => (rooms.length > 1 ? count(rooms.length, `${typeName} room`) : `${typeName} room`);
const people = ({ guests, plan }: Booking, who = count(guests, "guest")) => `${who}${plan === "breakfast" ? ", breakfast included" : ""}`;
// "Asha" for Asha Rao. After a title or an initial the name stays whole: "Capt. Rao", "A. Rao".
const TITLE = /^(.{1,3}|.+\.|miss|prof|capt|captain|major|colonel|commander|wing|shri)$/i;
const greeted = (name: string) => {
  const [first] = name.trim().split(/\s+/);
  return esc(TITLE.test(first) ? name.trim() : first);
};

// A car that fetches them.
const pickUp = ({ pick_up }: Booking, more = ""): Fact[] =>
  pick_up ? [{ name: "Pick-up", value: esc(pick_up.name), small: [`${rupees(pick_up.price)} extra`, pick_up.note && esc(pick_up.note), more].filter(Boolean).join(". ") }] : [];

type Letter = { to: string | undefined; subject: string; html: string };

const LETTERS: Record<Exclude<Kind, "request">, (booking: Booking, house: House) => Letter | null> = {
  booked: (b, house) =>
    b.state === "cancelled" || !isRealEmail(b.email)
      ? null
      : {
          to: b.email,
          subject: `Booked: ${days(b)}, code ${b.code}`,
          html: page(
            title(`You’re booked, ${greeted(b.name)}.`) +
              facts([
                { name: "Booking code", value: code(b.code) },
                { name: "Room", value: room(b), small: people(b) },
                { name: "Check-in", value: longDay(b.from), small: `from ${clock(house.times.checkIn)}` },
                ...pickUp(b, "We call you for the details."),
                { name: "Check-out", value: longDay(b.to), small: `until ${clock(house.times.checkOut)}` },
                { name: "To pay when you arrive", value: rupees(b.total), sum: true },
              ]) +
              button(toBooking(house, b), "See or cancel booking") +
              foot([
                "Please bring a photo ID for every guest: Aadhaar, passport or driving licence.",
                esc(house.address) + (house.site.where ? `. ${link(house.site.where.map, "Directions")}` : ""),
                `Day and night: ${phoneLink(house.phone)}`,
              ]),
            house
          ),
        },
  cancelled: (b, house) =>
    !isRealEmail(b.email)
      ? null
      : {
          to: b.email,
          subject: `Cancelled: ${days(b)}, code ${b.code}`,
          html: page(
            title("Your booking is cancelled") +
              p(`${room(b)}, ${days(b)}, code ${b.code}. Nothing to pay.`) +
              button(`${house.website}/?utm_source=cancellation_email&utm_medium=email`, "Book another stay") +
              foot([`Not you? Call us on ${phoneLink(house.phone)}, day and night.`]),
            house
          ),
        },
  booked_desk: (b, house) => ({
    to: desk(),
    subject: `New website booking: room ${numbers(b)}, ${days(b)}`,
    html: page((b.unchecked ? alarm("Email not checked, please call the guest.") : "") + forDesk(b, house)),
  }),
  cancelled_desk: (b, house) => ({
    to: desk(),
    subject: `Website booking cancelled: room ${numbers(b)}, ${days(b)}`,
    html: page(p(b.cancelled_by === "guest" ? "The guest cancelled." : "The desk cancelled.") + forDesk(b, house)),
  }),
};

// Whoever gets the food orders today: the front desk and the owner.
const desk = () => [process.env.ADMIN_EMAIL, process.env.OWNER_EMAIL].filter(Boolean).join(", ");
const numbers = ({ rooms }: Booking) => rooms.map(({ room }) => room).join(" and ");
const forDesk = (b: Booking, house: House) =>
  facts([
    { name: "Guest", value: esc(b.name), small: phoneLink(b.phone) },
    { name: "Room", value: `${esc(numbers(b))}, ${b.typeName}`, small: people(b, whoSleeps(house, b.type, b.rooms.map(({ guests }) => guests))) },
    { name: "Check-in", value: longDay(b.from), small: b.arrival && `arrives ${esc(b.arrival)}` },
    ...pickUp(b),
    { name: "Check-out", value: longDay(b.to) },
    { name: "GST invoice", value: b.company ? esc(b.company) : "No", small: esc(b.gstin) },
    { name: "To collect", value: rupees(b.state === "cancelled" ? 0 : b.total), sum: true },
    { name: "Code", value: code(b.code) },
  ]) + button(new URL("/admin/website", process.env.STAFF_APP_URL ?? house.website).href, "Open website bookings");

// Companies that ask for rooms, and guesthouses that ask for a demo of the software.
async function requestLetter(id: string): Promise<Letter | null> {
  const { rows } = await pool.query("SELECT * FROM website_requests WHERE id = $1", [id]);
  if (!rows[0]) return null;
  const { topic, name, company, phone, rooms, message, source } = rows[0];
  const found = foundText(source);
  const list: Fact[] = [
    { name: "Name", value: esc(name) },
    { name: topic === "software" ? "Guesthouse" : "Company", value: esc(company), small: rooms && count(rooms, "room") },
    { name: "Mobile number", value: phoneLink(phone) },
    ...(found ? [{ name: "Found us", value: esc(found) }] : []),
  ];
  return {
    to: process.env.REQUESTS_EMAIL || process.env.OWNER_EMAIL,
    subject: topic === "software" ? `Demo request: ${company}` : `Rooms for ${company}`,
    html: page(facts(list) + (message ? p(esc(message).replace(/\n/g, "<br>")) : "")),
  };
}

// An email that has become pointless is left out, such as "booked" for a stay that was cancelled meanwhile.
export async function sendEmail(kind: Kind, about: string): Promise<void> {
  const house = await readHouse();
  const booking = kind === "request" ? undefined : await readById(about);
  const letter = kind === "request" ? await requestLetter(about) : booking ? LETTERS[kind](booking, house) : null;
  if (letter?.to) await post(letter, house);
}

const post = (letter: Letter & { text?: string }, { sender }: House) =>
  stayMail.sendMail({ from: { name: sender, address: process.env.NODE_MAIL_FROM_EMAIL ?? "" }, ...letter });

// Goes out at once, because the guest waits for it. Nothing the visitor typed stands in it: it may be
// somebody else's address. No picture, no link and no word about booking, or Gmail puts it under
// "Promotions", where nobody is told that something has come.
export async function sendCodeEmail(to: string, digits: string): Promise<void> {
  const house = await readHouse();
  const lead = "Your verification code is";
  const what = "Type it in on the website. It works for 30 minutes.";
  const others = "Not you? Then you can ignore this email.";
  await post(
    {
      to,
      subject: `${digits} is your verification code`,
      html: plain([p(lead), big(digits), p(what), p(others), p(esc(house.name))]),
      text: `${lead} ${digits}\n\n${what}\n\n${others}\n\n${house.name}`,
    },
    house
  );
}

export function startWebsiteEmails() {
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    await sendDueEmails(sendEmail).catch((error) => console.error("Website emails failed:", error));
    busy = false;
  }, 15 * 1000);
}
