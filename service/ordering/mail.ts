// The emails around ordering. Only how they look and where they go; when they are sent is
// decided in followups.ts, guest.ts and order.ts.
import { randomUUID } from "crypto";
import nodemailer from "nodemailer";
import dotenv from "dotenv";
import pool from "../../db";
import { finalPrice, isMealOrder } from "../../constants";
import { guestName } from "../../models/guestDetailsSql";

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

// `dish` is what the offer gives, `terms` its second line, such as "With any snack or meal".
export async function sendCheckInEmail(to: string, name: string, room: string, dish: string, terms: string) {
  const gift = `free ${dish.toLowerCase()}`;
  await orderMail.sendMail({
    from: sender(process.env.COS_EMAIL),
    to,
    subject: `Your ${gift} is waiting`,
    html: page(
      p(`Hi ${esc(name)},`) +
        p(`Welcome to Anchorage. You are checked in to room ${esc(room)}.`) +
        p(`Your first order comes with a <b>${esc(gift)}</b>${terms ? `, ${esc(lowerFirst(terms.replace(/\.$/, "")))}` : ""}. No code needed.`) +
        button(tagged("/home", { room }, "check_in_email"), "See the menu") +
        p("Team Anchorage")
    ),
  });
}

// After staff rejected an order. The same words as on the guest's order page.
export async function sendCancellationEmail(to: string, name: string, room: string, order: { id: string; essentials: boolean; offer: boolean }) {
  const path = order.essentials ? "/essentials" : "/home";
  await orderMail.sendMail({
    from: sender(process.env.COS_EMAIL),
    to,
    subject: `Your order #${order.id} was cancelled`,
    html: page(
      p(`Dear ${esc(name || "Guest")},`) +
        p(`${order.essentials ? "The front desk can't do" : "The kitchen can't make"} your order <b>#${esc(order.id)}</b> now. It is cancelled, so there is <b>nothing to pay</b>.`) +
        (order.offer ? p("You can use your offer again on your next order.") : "") +
        button(tagged(path, { room }, "cancellation_email"), order.essentials ? "See the essentials" : "See the menu") +
        p(`For any question, please call the front desk: ${link(`tel:${DESK.replace(" ", "")}`, DESK)}.`) +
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

// The confirmation, for orders from the guest app and from the front desk. The owner and
// the front desk always get it, also when the guest has no email.
export async function sendOrderEmail(order_id: string) {
  const { rows } = await pool.query(
    `SELECT o.*, d.item_id, d.name, d.qty, d.price, d.category, d.time_to_prepare,
       ${guestName("s", "g")} AS guest, s.guest_email
     FROM orders o JOIN order_details d ON d.order_id::text = o.order_id::text
     LEFT JOIN bookings s ON s.booking_id = o.booking_id
     LEFT JOIN guests g ON g.email = s.guest_email
     WHERE o.order_id::text = $1`,
    [String(order_id)]
  );
  if (rows.length === 0) throw new Error(`order ${order_id} could not be read back`);
  const order = rows[0];

  const placed = Number(order.created_at);
  const sum = rows.reduce((total: number, row: any) => total + finalPrice(row.price) * row.qty, 0);
  const beforeGst = rows.reduce((total: number, row: any) => total + Number(row.price) * row.qty, 0);
  const gst = Number(order.gst) || 0;
  const total = beforeGst - (Number(order.discount) || 0) + gst;
  const minutes = Math.max(0, ...rows.map((row: any) => Number(row.time_to_prepare) || 0));
  const ready = placed + (minutes + (Number(order.delay) || 0)) * 60 * 1000;
  const essentials = rows.every((row: any) => row.category?.trim().toLowerCase() === "essentials");

  let when = `Ready in about ${minutes} minutes, at ${time(ready)}.`;
  if (essentials) when = "The front desk will bring it or call you.";
  if (isMealOrder(rows)) when = `Your order is scheduled for ${day(ready)}, ${time(ready)}.`;

  const row = (left: string, right: string, bold = false) =>
    `<tr><td style="padding:6px 0;font-size:15px;line-height:22px${bold ? ";font-weight:bold" : ""}">${left}</td><td align="right" style="padding:6px 0 6px 12px;font-size:15px;line-height:22px;white-space:nowrap${bold ? ";font-weight:bold" : ""}">${right}</td></tr>`;

  const toGuest = isRealEmail(order.guest_email);
  await orderMail.sendMail({
    from: sender(process.env.COS_EMAIL),
    to: toGuest ? order.guest_email.trim() : process.env.OWNER_EMAIL,
    cc: toGuest ? process.env.OWNER_EMAIL : undefined,
    bcc: process.env.ADMIN_EMAIL,
    subject: `Items Confirmation - [Order #${order.order_id}]`,
    html: page(
      p(`Dear ${esc(order.guest || "Guest")},`) +
        p(`Thank you for your order. We have received order <b>#${esc(order.order_id)}</b> for room <b>${esc(order.room)}</b>, placed on ${day(placed)} at ${time(placed)}.`) +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px;border-top:1px solid #E5E7EB;border-bottom:1px solid #E5E7EB">` +
        rows.map((item: any) => row(`${esc(item.name)} × ${item.qty}`, `₹${finalPrice(item.price) * item.qty}`)).join("") +
        (sum - total > 0 ? row("Offer", `−₹${sum - total}`) : "") +
        row("Total", `₹${total}`, true) +
        row("GST included", `₹${gst}`) +
        `</table>` +
        (order.remarks ? p(`Your note: ${esc(order.remarks)}`) : "") +
        p(when) +
        p(`For any change or question, please call the front desk: ${link(`tel:${DESK.replace(" ", "")}`, DESK)}.`) +
        p("Team Anchorage")
    ),
  });
}
