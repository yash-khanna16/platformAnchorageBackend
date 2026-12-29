// What the emails about website bookings and requests say.
import pool from "../../db";
import { button, esc, isRealEmail, link, p, page, stayMail } from "../ordering/mail";
import { Booking, readById } from "./bookings";
import { clock, count, longDay, range } from "./days";
import { House, readHouse } from "./house";
import { Kind, sendDueEmails } from "./outbox";

const call = ({ phone }: House) => link(`tel:${phone.replace(/ /g, "")}`, phone);
// Everything after # stays on the guest's own device, so the key is in no log.
const toBooking = ({ website }: House, { code, key }: Booking) => `${website}/booking?utm_source=booking_email&utm_medium=email#${code}.${key}`;

const rupees = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;
const days = ({ from, to }: Booking) => range(from, to);
const room = ({ typeName, rooms }: Booking) => (rooms.length > 1 ? count(rooms.length, `${typeName} room`) : `${typeName} room`);
const people = ({ guests, plan }: Booking) => `${count(guests, "guest")}${plan === "breakfast" ? ", breakfast included" : ""}`;

const row = (left: string, right: string, small = "") =>
  `<tr><td style="padding:9px 12px 9px 0;font-size:15px;line-height:22px;color:#6B7280;vertical-align:top">${left}</td>` +
  `<td style="padding:9px 0;font-size:15px;line-height:22px;font-weight:bold">${right}${small ? `<br><span style="font-weight:normal;color:#6B7280">${small}</span>` : ""}</td></tr>`;
const table = (rows: string[]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;border-top:1px solid #E5E7EB;border-bottom:1px solid #E5E7EB">${rows.join("")}</table>`;

type Letter = { to: string | undefined; subject: string; body: string };

// Whoever gets the food orders today: the front desk and the owner.
const staff = () => [process.env.ADMIN_EMAIL, process.env.OWNER_EMAIL].filter(Boolean).join(", ");

const LETTERS: Record<Exclude<Kind, "request">, (booking: Booking, house: House) => Letter | null> = {
  booked: (b, house) =>
    b.state === "cancelled" || !isRealEmail(b.email)
      ? null
      : {
          to: b.email,
          subject: `Booked: ${days(b)}, code ${b.code}`,
          body:
            p(`Dear ${esc(b.name)},`) +
            p("Your room is booked.") +
            table([
              row("Booking code", b.code),
              row("Room", room(b), people(b)),
              row("Check-in", longDay(b.from), `from ${clock(house.times.checkIn)}`),
              row("Check-out", longDay(b.to), `until ${clock(house.times.checkOut)}`),
              row("To pay when you arrive", rupees(b.total)),
            ]) +
            button(toBooking(house, b), "See or cancel booking") +
            p("Please bring a photo ID for every guest: Aadhaar, passport or driving licence.") +
            p(esc(house.address)) +
            p(`Day and night: ${call(house)}`),
        },
  cancelled: (b, house) =>
    !isRealEmail(b.email)
      ? null
      : {
          to: b.email,
          subject: `Cancelled: ${days(b)}, code ${b.code}`,
          body:
            p(`Dear ${esc(b.name)},`) +
            p(`Your booking is cancelled: ${room(b)}, ${days(b)}, code ${b.code}. Nothing to pay.`) +
            button(`${house.website}/?utm_source=cancellation_email&utm_medium=email`, "Book another stay") +
            p(`Not you? Call us on ${call(house)}, day and night.`),
        },
  booked_desk: (b) => ({
    to: staff(),
    subject: `New website booking: room ${numbers(b)}, ${days(b)}`,
    body: forDesk(b),
  }),
  cancelled_desk: (b) => ({
    to: staff(),
    subject: `Website booking cancelled: room ${numbers(b)}, ${days(b)}`,
    body: p(b.cancelled_by === "guest" ? "The guest cancelled." : "The desk cancelled.") + forDesk(b),
  }),
};

const numbers = ({ rooms }: Booking) => rooms.map(({ room }) => room).join(" and ");
const forDesk = (b: Booking) =>
  table([
    row("Guest", esc(b.name), esc(b.phone)),
    row("Room", `${esc(numbers(b))}, ${b.typeName}`, people(b)),
    row("Check-in", longDay(b.from), b.arrival ? `arrives ${esc(b.arrival)}` : ""),
    row("Check-out", longDay(b.to)),
    row("GST invoice", b.company ? esc(b.company) : "No", esc(b.gstin)),
    row("To collect", rupees(b.total)),
    row("Code", b.code),
  ]);

// Companies that ask for rooms, and guesthouses that ask for a demo of the software.
async function requestLetter(id: string): Promise<Letter | null> {
  const { rows } = await pool.query("SELECT * FROM website_requests WHERE id = $1", [id]);
  if (!rows[0]) return null;
  const { topic, name, company, phone, rooms, message } = rows[0];
  return {
    to: process.env.REQUESTS_EMAIL || process.env.OWNER_EMAIL,
    subject: topic === "software" ? `Demo request: ${company}` : `Rooms for ${company}`,
    body: table([
      row("Name", esc(name)),
      row(topic === "software" ? "Guesthouse" : "Company", esc(company), rooms ? count(rooms, "room") : ""),
      row("Mobile number", esc(phone)),
      ...(message ? [row("Message", esc(message).replace(/\n/g, "<br>"))] : []),
    ]),
  };
}

// An email that has become pointless is left out, such as "booked" for a stay that was cancelled meanwhile.
export async function sendEmail(kind: Kind, about: string): Promise<void> {
  const house = await readHouse();
  const booking = kind === "request" ? undefined : await readById(about);
  const letter = kind === "request" ? await requestLetter(about) : booking ? LETTERS[kind](booking, house) : null;
  if (!letter?.to) return;
  await stayMail.sendMail({
    from: { name: house.sender, address: process.env.NODE_MAIL_FROM_EMAIL ?? "" },
    to: letter.to,
    subject: letter.subject,
    html: page(letter.body, { url: house.logo, name: house.name }),
  });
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
