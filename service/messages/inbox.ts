// What WhatsApp tells us: the front desk typed, a guest answered, a message was read.
//
// The front desk answers guests. The software only does what it can't get wrong: it takes an email ID
// into the booking, keeps a photo after the guest's yes, and stops when a guest writes STOP.
//
// WhatsApp tells everything again when we didn't hear it, so all of this can safely run twice.
import pool from "../../db";
import { saveGuestEmail } from "../guestservice";
import { namePhoto } from "../ordering/checkin";
import { fullName, personKey } from "../ordering/guest";
import { MINUTE } from "../ordering/hours";
import { isRealEmail, whyNotSent } from "../ordering/mail";
import { keepFile } from "../ordering/storage";
import { Arrival, guestsWith } from "./arrivals";
import { deskWrote, isOff, isQuiet, readChats, setStopped } from "./chats";
import { codeOf, linkTo } from "./link";
import type { Moment } from "./originals";
import { emailIsKnown, sendAsEmailInstead } from "./send";
import { messageSettings } from "./settings";
import { readTexts } from "./texts";
import { answerWithLink, answerWithText, askWithButtons, fetchPicture, isOurAccount, isOurNumber, noteTrouble } from "./whatsapp";
import { write } from "./write";

const HOUR = 60 * MINUTE;

export async function takeIn(told: any) {
  if (told?.object !== "whatsapp_business_account") return;
  const entries = (told.entry ?? []).filter((entry: any) => isOurAccount(entry?.id));
  for (const { field, value } of entries.flatMap((entry: any) => entry.changes ?? [])) {
    if (!isOurNumber(value?.metadata?.phone_number_id)) continue;
    if (field === "smb_message_echoes") for (const { to, timestamp } of value.message_echoes ?? []) if (to) await deskWrote(to, Number(timestamp) * 1000);
    if (field === "messages") {
      for (const status of value.statuses ?? []) await becameOf(status);
      for (const message of value.messages ?? []) if (message.from) await guestWrote(message.from, message);
    }
  }
}

// ---- What became of a message

const STEPS = ["sending", "sent", "delivered", "read"];
const NOT_ON_WHATSAPP = 131026;

async function becameOf({ id, status, errors }: { id: string; status: string; errors?: { code: number }[] }) {
  if (status !== "failed") {
    // They don't always come in order.
    await pool.query("UPDATE messages SET state = $2 WHERE wa_id = $1 AND array_position($3::text[], state) < array_position($3::text[], $2)", [id, status, STEPS]);
    return;
  }
  const code = errors?.[0]?.code;
  console.error("A message was not delivered:", code);
  noteTrouble(code);
  const { rows } = await pool.query("UPDATE messages SET state = $2 WHERE wa_id = $1 AND state IN ('sending', 'sent') RETURNING booking_id, kind", [
    id,
    code === NOT_ON_WHATSAPP ? "no_whatsapp" : "failed",
  ]);
  if (code !== NOT_ON_WHATSAPP) return;
  for (const { booking_id, kind } of rows) {
    await sendAsEmailInstead(booking_id, kind).catch((error) => console.error("A message could not go out as an email either:", whyNotSent(error)));
  }
}

// ---- What guests write

// The words for an answer. Null when staff switched it off, or everything that goes out by itself.
async function answerTo(at: Moment, guest: Arrival): Promise<string | null> {
  const [all, settings] = await Promise.all([readTexts(), messageSettings()]);
  const message = all.find((one) => one.at === at && one.on);
  return message && settings.by_itself ? write(message, guest, settings).text : null;
}

async function guestWrote(number: string, message: any) {
  const words: string = message.text?.body ?? message.button?.text ?? "";
  if (/^\W*stop\W*$/i.test(words)) return setStopped(number, true);
  if (/^\W*start\W*$/i.test(words)) return setStopped(number, false);
  const chat = (await readChats([number])).get(number);
  const silent = isQuiet(chat) || isOff(chat) || Boolean(chat?.stopped);
  const yesOrNo = /^\W*(yes|no)\W*$/i.exec(words)?.[1].toLowerCase();
  if (words && !yesOrNo) return emailCame(number, words, silent);
  if (silent) return; // the front desk is there
  if (yesOrNo) return photoAnswered(number, `photo-${yesOrNo}`);
  if (message.type === "interactive") return photoAnswered(number, message.interactive?.button_reply?.id);
  const picture = message.image ?? message.document;
  if (picture) return photoCame(number, picture);
}

// A guest sends an email ID, maybe because somebody asked for it. It is saved also while the front desk
// writes in the chat, only the thanks stay away then. A second address corrects the first one, but never
// one that staff typed in.
//
// "Send the bill to office@…" has an address too. So it counts only with nothing but such words around
// it, or the guest's name. Everything else is for the front desk.
const ADDRESS = /[^\s@<>()[\]:;,"']+@[^\s@<>()[\]:;,"']+\.[a-z]{2,}/gi;
const AROUND = new Set(
  "a afternoon address and dear e email emailid evening good hello here hi id is it kindly ma'am madam mail mailid mam morning my ok okay pls please regards sir sure thank thanks the this yes you your".split(" ")
);

async function emailCame(number: string, words: string, silent: boolean) {
  const found = new Set((words.match(ADDRESS) ?? []).map((email) => email.toLowerCase()));
  const [email] = found;
  if (found.size !== 1 || !isRealEmail(email)) return;
  const guests = (await guestsWith(number)).filter((guest) => !isRealEmail(guest.email) || guest.email.toLowerCase() === guest.sent.thanks?.details);
  // Two people on one number: nobody knows whose it is.
  if (new Set(guests.map(fullName)).size !== 1 || guests.every((guest) => guest.email.toLowerCase() === email)) return;
  const names = guests[0].name.toLowerCase().split(/[\s.]+/);
  const around = words.replace(ADDRESS, " ").toLowerCase().match(/[^\s\d.,:;!?()<>"_\-–—*]+/g) ?? [];
  if (!around.every((word) => AROUND.has(word) || names.includes(word))) return;
  const answer = silent ? null : await answerTo("email_sent", { ...guests[0], email });
  for (const { booking_id } of guests) {
    await saveGuestEmail(booking_id, email);
    // Written down also without an answer: that is how a second address is known to correct this one.
    await pool.query(
      `INSERT INTO messages (booking_id, kind, state, details) VALUES ($1, 'thanks', $3, $2)
       ON CONFLICT (booking_id, kind) DO UPDATE SET details = excluded.details, state = excluded.state, at = now()`,
      [booking_id, email, answer ? "sent" : "saved"]
    );
    await emailIsKnown(booking_id);
  }
  if (answer) await answerWithText(number, answer);
}

// ---- A photo in the chat
//
// We never ask for one there, WhatsApp doesn't allow it. The way to check in is the button to our own
// page. If a photo comes anyway, it is kept after the guest's yes and waits on that page.

const KINDS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
const YES = "photo-yes";

const stillToCheckIn = (guest: Arrival) => !guest.front && !guest.arrived_at && Math.abs(guest.arrives.getTime() - Date.now()) < 24 * HOUR;

async function photoCame(number: string, picture: { id: string; mime_type: string }) {
  const guests = (await guestsWith(number)).filter(stillToCheckIn);
  if (guests.length === 0 || !KINDS[picture.mime_type]) return;
  const [guest] = guests;
  const question = await answerTo("photo_sent", guest);
  if (!question) return;
  if (new Set(guests.map(fullName)).size > 1) return answerWithLink(number, "Kindly complete your check-in here.", "Check in", linkTo(guest.booking_id));

  // The front and the back often come one after the other. They are asked about once.
  const asked = guest.sent.photo?.state === "asked" && Date.now() - new Date(guest.sent.photo.at).getTime() < 10 * MINUTE ? guest.sent.photo.details!.split(" ") : [];
  if (asked.includes(picture.id)) return;
  await pool.query(
    `INSERT INTO messages (booking_id, kind, state, details) VALUES ($1, 'photo', 'asked', $2)
     ON CONFLICT (booking_id, kind) DO UPDATE SET state = 'asked', details = excluded.details, at = now()`,
    [guest.booking_id, [...asked, picture.id].slice(-2).join(" ")]
  );
  if (asked.length === 0) await askWithButtons(number, question, { [YES]: "Yes", "photo-no": "No" });
}

async function photoAnswered(number: string, pressed: unknown) {
  const guest = (await guestsWith(number)).find((one) => one.sent.photo?.state === "asked" && stillToCheckIn(one));
  if (!guest) return;
  const note = (state: string, details: string | null) =>
    pool.query("UPDATE messages SET state = $2, details = $3, at = now() WHERE booking_id = $1 AND kind = 'photo'", [guest.booking_id, state, details]);
  if (pressed !== YES) return note("refused", null);
  const names: string[] = [];
  try {
    for (const id of guest.sent.photo!.details!.split(" ")) {
      const { file, type } = await fetchPicture(id);
      const named = await namePhoto({ code: codeOf(guest.booking_id) }, personKey(guest), KINDS[type] ?? "jpg");
      if (!named.ok) return; // checked in meanwhile
      await keepFile(named.name, file, type);
      names.push(named.name);
    }
  } catch (error) {
    console.error("A photo from the chat could not be saved:", error);
    await note("failed", null);
    return answerWithLink(number, "We could not save the photo. Kindly take it here.", "Check in", linkTo(guest.booking_id));
  }
  await note("saved", names.join(" "));
  await answerWithLink(number, "Thank you, it is saved with your booking. Kindly complete your check-in here.", "Check in", linkTo(guest.booking_id));
}
