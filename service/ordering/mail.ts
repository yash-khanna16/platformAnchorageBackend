// The emails around ordering. Only how they look and where they go; when they are sent is
// decided in followups.ts, guest.ts and order.ts.
import { randomUUID } from "crypto";
import nodemailer from "nodemailer";
import dotenv from "dotenv";
import pool from "../../db";
import { billOf, isMealOrder, isRequest } from "../../constants";
import { guestName } from "../../models/guestDetailsSql";
import type { Treat } from "./menu";
import { pictureWithChai } from "./pictures";

dotenv.config();

export const APP = "https://orders.platformanchorage.com";
const VIDEO = "https://youtu.be/Dx91cUGQwCo";
const LOGO = "https://drive.usercontent.google.com/download?id=10uMrHQslBy2zOrWxaQ03nAvSbwTQZiQZ";
const DESK = "+91 8287340468";

// Same two mailboxes as before: one for the stay, one for orders.
export const stayMail = nodemailer.createTransport({
  host: "smtp.mailgun.org",
  port: 587,
  auth: { user: process.env.NODE_MAIL_USER, pass: process.env.NODEMAILER_PASSWORD },
});
const orderMail = nodemailer.createTransport({
  host: "us3.smtp.mailhostbox.com",
  port: 587,
  auth: { user: process.env.COS_EMAIL_USER, pass: process.env.COS_EMAIL_PASSWORD },
});

// The name guests see as the sender. The address stays the mailbox's own.
export const sender = (address: string | undefined) => ({ name: "CVKA Delhi", address: address ?? "" });

// Staff fill in an address at chotahaathi.com when a guest has none.
export const noEmail = () => `${randomUUID()}@chotahaathi.com`;
export const isRealEmail = (email: string | null | undefined): email is string =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email?.trim() ?? "") && !/@chotahaathi\.com$/i.test(email!.trim());

// Why an email did not go out, for the log. The error itself also names the address.
export const whyNotSent = (error: any) => [error?.code ?? error?.message, error?.responseCode].filter(Boolean).join(" ");

export const esc = (text: unknown) =>
  String(text ?? "").replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[sign] as string));

const p = (html: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:23px">${html}</p>`;
const link = (url: string, text: string) => `<a href="${esc(url)}" style="color:#B91C1C">${text}</a>`;
const button = (url: string, text: string, colour = "#DC2626") =>
  `<p style="margin:0 0 14px"><a href="${esc(url)}" style="display:block;background:${colour};color:#FFFFFF;font-size:16px;line-height:22px;font-weight:bold;text-align:center;text-decoration:none;padding:14px;border-radius:12px">${text}</a></p>`;
const quietButton = (url: string, text: string) =>
  `<p style="margin:0 0 14px"><a href="${esc(url)}" style="display:block;border:1px solid #DC2626;color:#B91C1C;font-size:16px;line-height:22px;font-weight:bold;text-align:center;text-decoration:none;padding:13px;border-radius:12px">${text}</a></p>`;

const page = (body: string) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;font-family:Arial,sans-serif;color:#1F2937;background:#FFFFFF">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:20px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px"><tr><td>
<img src="${LOGO}" alt="Anchorage" width="64" style="display:block;margin:0 0 18px">
${body}
</td></tr></table></td></tr></table></body></html>`;

const tagged = (path: string, values: Record<string, string>, source: string) =>
  `${APP}${path}?${new URLSearchParams({ ...values, utm_source: source, utm_medium: "email" })}`;

export async function sendCodeEmail(to: string, code: string) {
  await stayMail.sendMail({
    from: sender(process.env.NODE_MAIL_FROM_EMAIL),
    to,
    subject: `${code} is your Anchorage code`,
    html: page(
      p("Dear Guest,") +
        p("Use this code to confirm your order:") +
        `<p style="margin:0 0 14px;font-size:32px;line-height:40px;font-weight:bold;letter-spacing:6px">${code}</p>` +
        p("It works for 10 minutes. If you are not ordering, you can ignore this email.") +
        p("Team Anchorage")
    ),
  });
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

// Three snacks side by side. A tap opens the cart with the snack and the free dish in it. Empty when there
// are not enough snacks with a picture, then the email only has its button.
function snackTiles({ free, snacks }: Treat, room: string, source: string): string {
  const shown = snacks.flatMap((dish) => {
    const picture = pictureWithChai(dish.item_id, free.item_id);
    return picture ? [{ dish, picture, url: esc(tagged("/cart", { room, snack: dish.item_id, free: free.item_id }, source)) }] : [];
  }).slice(0, 3);
  if (shown.length < 2) return "";

  // One row each for the pictures, the names and the prices: a name on two lines moves all of them.
  const line = "1px solid #E5E7EB";
  const row = (cell: (one: (typeof shown)[number]) => string, style: string) =>
    `<tr>${shown
      .map((one) => `<td width="${Math.floor(94 / shown.length)}%" align="center" style="border-left:${line};border-right:${line};${style}">${cell(one)}</td>`)
      .join(`<td width="8" style="width:8px;font-size:0;line-height:0">&nbsp;</td>`)}</tr>`;
  const to = (url: string, style: string, html: string) => `<a href="${url}" style="display:block;text-decoration:none;font-weight:bold;${style}">${html}</a>`;
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px;border-collapse:separate;table-layout:fixed">` +
    row(({ dish, picture, url }) => to(url, "font-size:13px;line-height:18px;color:#4B5563", `<img src="${APP}${picture}" alt="${dish.type === "veg" ? "Veg" : "Non-veg"}" width="${Math.floor(460 / shown.length)}" style="display:block;width:100%;height:auto;border:0;border-radius:13px 13px 0 0">`), `border-top:${line};border-radius:14px 14px 0 0`) +
    row(({ dish, url }) => to(url, "padding:2px 5px 0;font-size:14px;line-height:18px;color:#1F2937;word-wrap:break-word", esc(dish.name)), "") +
    row(({ dish, url }) => to(url, "margin:8px;padding:8px 0;border-radius:18px;background:#DC2626;font-size:16px;line-height:20px;color:#FFFFFF", `₹${dish.price}`), `border-bottom:${line};border-radius:0 0 14px 14px`) +
    `</table>`
  );
}

const menuButton = (room: string, source: string, tiles: string) =>
  tiles ? quietButton(tagged("/home", { room }, source), "See the whole menu") : button(tagged("/home", { room }, source), "See the menu");
const freeName = ({ free }: Treat) => `free ${free.name.toLowerCase()}`;

// `treat` is what the offer gives, its text is the second line of the offer, such as "With any snack or meal".
export async function sendCheckInEmail(to: string, name: string, room: string, treat: Treat, services: boolean) {
  const terms = treat.offer.text;
  const tiles = snackTiles(treat, room, "check_in_email");
  await orderMail.sendMail({
    from: sender(process.env.COS_EMAIL),
    to,
    subject: `Your ${freeName(treat)} is waiting`,
    html: page(
      p(`Hi ${esc(name)},`) +
        p(`Welcome to Anchorage. You are checked in to room ${esc(room)}.`) +
        p(`Your first order comes with a <b>${esc(freeName(treat))}</b>${terms ? `, ${esc(lowerFirst(terms.replace(/\.$/, "")))}` : ""}. No code needed.`) +
        tiles +
        menuButton(room, "check_in_email", tiles) +
        (services ? p("Need towels, cleaning or a car?") + quietButton(tagged("/services", { room }, "check_in_email"), "See the services") : "") +
        p("Team Anchorage")
    ),
  });
}

export async function sendTeaTimeEmail(to: string, name: string, room: string, treat: Treat) {
  const dish = treat.free.name.toLowerCase();
  const tiles = snackTiles(treat, room, "tea_time_email");
  await orderMail.sendMail({
    from: sender(process.env.COS_EMAIL),
    to,
    subject: `Tea time? Your ${dish} is free`,
    html: page(
      p(`Hi ${esc(name)},`) +
        p(`Hungry before dinner? Pick a snack and we bring it to your room, with a ${esc(freeName(treat))}.`) +
        tiles +
        menuButton(room, "tea_time_email", tiles) +
        `<p style="margin:0 0 14px;font-size:14px;line-height:21px;color:#4B5563">The ${esc(dish)} is free with your first order. You pay for the snack at the front desk. Prices are before GST.</p>` +
        p("Team Anchorage")
    ),
  });
}

const askTheDesk = `please call the front desk: ${link(`tel:${DESK.replace(" ", "")}`, DESK)}.`;

// After staff rejected an order of food. The same words as on the guest's order page.
export async function sendCancellationEmail(to: string, name: string, room: string, order: { id: string; offer: boolean }) {
  await orderMail.sendMail({
    from: sender(process.env.COS_EMAIL),
    to,
    subject: `Your order #${order.id} was cancelled`,
    html: page(
      p(`Dear ${esc(name || "Guest")},`) +
        p(`The kitchen can't make your order <b>#${esc(order.id)}</b> now. It is cancelled, so there is <b>nothing to pay</b>.`) +
        (order.offer ? p("You can use your offer again on your next order.") : "") +
        button(tagged("/home", { room }, "cancellation_email"), "See the menu") +
        p(`For any question, ${askTheDesk}`) +
        p("Team Anchorage")
    ),
  });
}

export async function sendThankYouEmail(to: string, booking_id: string) {
  await stayMail.sendMail({
    from: sender(process.env.NODE_MAIL_FROM_EMAIL),
    to,
    subject: "Thank you for staying with us",
    html: page(
      p("Dear Guest,") +
        p("Thank you for staying at Anchorage. We hope you rested well.") +
        p("How was your stay? It takes a minute.") +
        button(tagged("/feedback", { booking_id }, "thank_you_email"), "Tell us") +
        p(`The story of our founders is on YouTube: ${link(VIDEO, "watch the podcast")}.`) +
        p("On your next stay, your last order is one tap away.") +
        p("Team Anchorage")
    ),
  });
}

// For staff: a link to choose the password of their login. `kind` says how it came about.
export async function sendPasswordLink(to: string, name: string, link: string, kind: "invitation" | "new" | "forgotten") {
  const { host } = new URL(link);
  const words = {
    invitation: [`You can now use the staff app at ${host}. Choose a password to start.`, "The link works once, within 7 days.", "Not expecting this? You can ignore this email."],
    new: ["Your manager sent you this link. Choose a new password to sign in again.", "The link works once, within 7 days.", ""],
    forgotten: [`Choose a new password for the staff app at ${host}.`, "The link works once, within 1 hour.", "You didn't ask for this? You can ignore this email. Your old password still works."],
  }[kind];
  await stayMail.sendMail({
    from: sender(process.env.NODE_MAIL_FROM_EMAIL),
    to,
    subject: kind === "invitation" ? `Your login for ${host}` : `Choose a new password for ${host}`,
    html: page(
      p(name ? `Hello ${esc(name)},` : "Hello,") +
        p(words[0]) +
        button(link, "Choose a password", "#0B6BCB") +
        p(words[1]) +
        (words[2] ? p(words[2]) : "")
    ),
  });
}

// After 3 stars or fewer. An order is usually rated during the stay, a stay after it.
export async function sendSorryEmail(to: string, name: string, order_id: string | null) {
  const about = order_id ? `your order <b>#${esc(order_id)}</b>` : "your stay";
  await stayMail.sendMail({
    from: sender(process.env.NODE_MAIL_FROM_EMAIL),
    to,
    subject: `We are sorry about your ${order_id ? "order" : "stay"}`,
    html: page(
      p(`Dear ${esc(name)},`) +
        p(`Thank you for telling us about ${about}. We are sorry it was not as good as it should have been.`) +
        p(order_id ? "If we can still put it right, please call the front desk." : "We would like to hear more and do better.") +
        button(`tel:${DESK.replace(" ", "")}`, `Call ${DESK}`) +
        p("Team Anchorage")
    ),
  });
}

type Letter = {
  subject: string;
  text: string;
  button: { words: string; link: string } | null;
  address: string; // of the house. Where it stands in the text, it opens the map
  map: string;
};

// A message to a guest as an email, word for word. *This* is bold, and lines that all begin with a bold
// word and a colon, such as "*Check-in:* 31 December", become a table.
export async function sendAsEmail(email: string, { subject, text, button: below, address, map }: Letter) {
  const written = (words: string) => {
    const html = esc(words).replace(/\*([^*\n]+)\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
    return address ? html.replace(esc(address), () => link(map, esc(address))) : html;
  };
  const line = "border-bottom:1px solid #E5E7EB;font-size:15px;line-height:23px";
  const row = ([, what, value]: string[]) =>
    `<tr><td width="96" valign="top" style="padding:11px 0;${line};color:#4B5563">${written(what)}</td><td valign="top" style="padding:11px 0;${line};font-weight:bold">${written(value)}</td></tr>`;
  const paragraphs = text.split("\n\n").map((paragraph) => {
    const rows = paragraph.split("\n").map((one) => /^\*([^*]+):\*\s*(.+)$/.exec(one));
    if (!rows.every((one) => one)) return p(written(paragraph));
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px;border-top:1px solid #E5E7EB">${rows.map((one) => row(one!)).join("")}</table>`;
  });
  if (below) {
    const { origin, pathname, searchParams } = new URL(below.link);
    const url = origin === APP ? tagged(pathname, Object.fromEntries(searchParams), "arrival_email") : below.link;
    paragraphs.splice(-1, 0, button(url, esc(below.words))); // above the regards
  }
  await stayMail.sendMail({ from: sender(process.env.NODE_MAIL_FROM_EMAIL), to: email, subject, html: page(paragraphs.join("")) });
}

// The welcome text is kept on the Emails page. Staff put these words where they belong.
export function fillWelcomeText(content: string, booking: { name: string; booking_id: string; room: string }): string {
  return content
    .replace("Guest", () => booking.name)
    .replace("bookingid", () => booking.booking_id)
    .replace("roomnumber", () => encodeURIComponent(booking.room));
}

const inIndia = (at: number, format: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", ...format }).format(at);
const day = (at: number) => inIndia(at, { day: "numeric", month: "long", year: "numeric" });
const time = (at: number) => inIndia(at, { hour: "numeric", minute: "2-digit", hour12: true });

// "Fri 1 Jan, 4:30 am"
const dayAndTime = (at: number) => `${inIndia(at, { weekday: "short" })} ${inIndia(at, { day: "numeric", month: "short" })}, ${time(at)}`;

const list = (rows: string) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px;border-top:1px solid #E5E7EB;border-bottom:1px solid #E5E7EB">${rows}</table>`;
const row = (left: string, right: string, bold = false) =>
  `<tr><td style="padding:6px 0;font-size:15px;line-height:22px${bold ? ";font-weight:bold" : ""}">${left}</td><td align="right" style="padding:6px 0 6px 12px;font-size:15px;line-height:22px${bold ? ";font-weight:bold" : ""}">${right}</td></tr>`;

const readRows = async (order_id: string) => {
  const { rows } = await pool.query(
    `SELECT o.*, d.item_id, d.name, d.qty, d.price, d.category, d.time_to_prepare,
       ${guestName("s", "g")} AS guest_name, s.guest_email
     FROM orders o JOIN order_details d ON d.order_id::text = o.order_id::text
     LEFT JOIN bookings s ON s.booking_id = o.booking_id
     LEFT JOIN guests g ON g.email = s.guest_email
     WHERE o.order_id::text = $1`,
    [String(order_id)]
  );
  if (rows.length === 0) throw new Error(`order ${order_id} could not be read back`);
  return rows;
};

// What a request is about: "Fresh towels × 2" or "Airport drop: Terminal 3, Fri 1 Jan, 4:30 am".
function aboutRequest(rows: any[]) {
  const what = rows.map(({ name, qty }) => (qty > 1 ? `${name} × ${qty}` : name)).join(", ");
  const when = rows[0].wanted_at ? dayAndTime(new Date(rows[0].wanted_at).getTime()) : null;
  return { what, when, whole: when ? `${what}, ${when}` : what, total: billOf(rows, rows[0]).total };
}

// What an order costs, in the same words in every email about it.
function whatItCosts(rows: any[]) {
  const { gst, saving, total } = billOf(rows, { ...rows[0], platform_fee: 0, platform_fee_gst: 0 });
  return list(
    rows.map((item: any) => row(`${esc(item.name)} × ${item.qty}`, `₹${Number(item.price) * item.qty}`)).join("") +
      (gst > 0 ? row("GST (5%)", `₹${gst}`) : "") +
      (saving > 0 ? row("Offer", `−₹${saving}`) : "") +
      row("Total", `₹${total}`, true)
  );
}

// The confirmation, for orders from the guest app and from the front desk. The owner and
// the front desk always get it, also when the guest has no email. A guest who asked the front desk for
// something hears once it is confirmed, and nobody gets an email about free towels.
export async function sendOrderEmail(order_id: string) {
  const rows = await readRows(order_id);
  const order = rows[0];
  const request = isRequest(rows) ? aboutRequest(rows) : null;
  if (request?.total === 0) return;

  const placed = Number(order.created_at);
  const minutes = Math.max(0, ...rows.map((item: any) => Number(item.time_to_prepare) || 0));
  const ready = placed + (minutes + (Number(order.delay) || 0)) * 60 * 1000;

  let when = `Ready in about ${minutes} minutes, at ${time(ready)}.`;
  if (request) when = request.when ? `For <b>${request.when}</b>.` : "As soon as possible.";
  if (isMealOrder(rows)) when = `Your order is scheduled for ${day(ready)}, ${time(ready)}.`;

  const toGuest = !request && isRealEmail(order.guest_email);
  await orderMail.sendMail({
    from: sender(process.env.COS_EMAIL),
    to: toGuest ? order.guest_email.trim() : process.env.OWNER_EMAIL,
    cc: toGuest ? process.env.OWNER_EMAIL : undefined,
    bcc: process.env.ADMIN_EMAIL,
    subject: request ? `Room ${order.room}: ${request.whole} - [Order #${order.order_id}]` : `Items Confirmation - [Order #${order.order_id}]`,
    html: page(
      (request
        ? p(`Room <b>${esc(order.room)}</b>, ${esc(order.guest_name || "Guest")}, asks the front desk for this. Order <b>#${esc(order.order_id)}</b>, placed on ${day(placed)} at ${time(placed)}.`)
        : p(`Dear ${esc(order.guest_name || "Guest")},`) +
          p(`Thank you for your order. We have received order <b>#${esc(order.order_id)}</b> for room <b>${esc(order.room)}</b>, placed on ${day(placed)} at ${time(placed)}.`)) +
        whatItCosts(rows) +
        (order.remarks ? p(`${request ? "Note" : "Your note"}: ${esc(order.remarks)}`) : "") +
        p(when) +
        (request ? "" : p(`For any change or question, ${askTheDesk}`) + p("Team Anchorage"))
    ),
  });
}

// The food is in the room.
export async function sendDeliveredEmail(order_id: string) {
  const rows = await readRows(order_id);
  const { guest_name, guest_email, room } = rows[0];
  if (isRequest(rows) || !isRealEmail(guest_email)) return;

  await orderMail.sendMail({
    from: sender(process.env.COS_EMAIL),
    to: guest_email.trim(),
    subject: `Items Delivered - [Order #${order_id}]`,
    html: page(
      p(`Dear ${esc(guest_name || "Guest")},`) +
        p(`Your order <b>#${esc(order_id)}</b> was delivered to room <b>${esc(room)}</b>.`) +
        whatItCosts(rows) +
        p(`If something is missing, ${askTheDesk}`) +
        p("Team Anchorage")
    ),
  });
}

// The front desk has said yes. Only where there is a time to keep or something to pay.
export async function sendConfirmedEmail(order_id: string) {
  const rows = await readRows(order_id);
  const { guest_name, guest_email, room } = rows[0];
  const { what, when, whole, total } = aboutRequest(rows);
  if (!isRequest(rows) || (!when && total === 0) || !isRealEmail(guest_email)) return;

  await orderMail.sendMail({
    from: sender(process.env.COS_EMAIL),
    to: guest_email.trim(),
    subject: `Confirmed: ${whole}`,
    html: page(
      p(`Dear ${esc(guest_name || "Guest")},`) +
        p("The front desk has confirmed your request.") +
        list(row("What", esc(what), true) + (when ? row("When", when, true) : "") + (total > 0 ? row("Total, with GST", `₹${total}`, true) : "")) +
        button(tagged("/orders", { room }, "request_email"), "See it in the app") +
        p(`${total > 0 ? "Pay at the front desk. " : ""}To change something, ${askTheDesk}`) +
        p("Team Anchorage")
    ),
  });
}

// The front desk has said no, and why. The order is deleted by now, so its rows come along.
export async function sendRefusedEmail(rows: any[], reason: string) {
  const { guest_name, guest_email, room } = rows[0];
  const { what, when, whole, total } = aboutRequest(rows);
  await orderMail.sendMail({
    from: sender(process.env.COS_EMAIL),
    to: guest_email.trim(),
    subject: `Not possible: ${whole}`,
    html: page(
      p(`Dear ${esc(guest_name || "Guest")},`) +
        p(`The front desk can't do this${when ? "" : " now"}: <b>${esc(what)}</b>${when ? `, ${when}` : ""}.`) +
        (reason ? p(`“${esc(reason)}”`) : "") +
        (total > 0 ? p("There is <b>nothing to pay</b>.") : "") +
        (when && rows.length === 1
          ? button(tagged("/services", { room, ask: rows[0].item_id }, "request_email"), "Pick another time")
          : button(tagged("/services", { room }, "request_email"), "See the services")) +
        p(`For any question, ${askTheDesk}`) +
        p("Team Anchorage")
    ),
  });
}
