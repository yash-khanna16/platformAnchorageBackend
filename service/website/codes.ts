// The code that shows that an email is the guest's own. Before that, no room is booked.
//
// Nothing about it is saved. After a restart an old code doesn't work, and the guest gets a new one.
// What fails on our own side never keeps anybody from booking: then the front desk calls the guest.
import { randomInt } from "crypto";
import { promises } from "dns";
import { whyNotSent } from "../ordering/mail";
import { isBooked, NewBooking, Refused, whyNot } from "./bookings";
import { waitFor } from "./limits";
import { sendCodeEmail } from "./mail";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const LIFE = 30 * MINUTE; // the email says so
const TRIES = 5;

type Outcome = "sent" | "nobody" | "down";
type Code = { digits: string; at: number; tries: number; outcome: Promise<Outcome> };
const codes = new Map<string, Code>(); // by the email it went to
const confirmed = new Map<string, number>(); // by visit and email, since when

setInterval(() => {
  const now = Date.now();
  codes.forEach(({ at }, email) => at + LIFE < now && codes.delete(email));
  confirmed.forEach((at, key) => at + 12 * 60 * MINUTE < now && confirmed.delete(key));
}, 10 * MINUTE).unref();

// `visit`: the open tab, so that an email confirmed there counts only there. `typed`: "" for the first time.
type Asks = { visit: string; typed: string; visitor: string };

// What the guest has to do first, or that the room can be booked now.
export async function checkEmail(input: NewBooking, { visit, typed, visitor }: Asks, now: number): Promise<Refused | { unchecked: boolean }> {
  const { email } = input;
  const key = `${visit} ${email}`;
  // Already booked: only our answer got lost.
  if ((await isBooked(input)) || confirmed.has(key)) return { unchecked: false };

  if (typed) {
    const minutes = waitFor("typed code", visitor, 30, 60);
    if (minutes) return { ok: false, reason: "wait", minutes };
    const wrong = tryCode(email, typed);
    if (wrong) return { ok: false, reason: "code", code: wrong };
    confirmed.set(key, Date.now());
    return { unchecked: false };
  }

  // Nobody has to look for an email if the room is gone anyway.
  const refused = await whyNot(input, now);
  if (refused) return refused;
  const sent = await send(email, visitor);
  if (typeof sent === "number") return { ok: false, reason: "wait", minutes: sent };
  if (sent === "nobody") return { ok: false, reason: "email" };
  return sent === "sent" ? { ok: false, reason: "code", code: "sent" } : { unchecked: true };
}

function tryCode(email: string, typed: string): "wrong" | "old" | null {
  const code = codes.get(email);
  if (!code || code.at + LIFE < Date.now() || code.tries >= TRIES) return "old";
  if (code.digits === typed) {
    codes.delete(email); // works once
    return null;
  }
  code.tries += 1;
  return code.tries < TRIES ? "wrong" : "old";
}

// Gives back the minutes to wait, if it was too often.
async function send(email: string, visitor: string): Promise<Outcome | number> {
  const before = codes.get(email);
  const now = Date.now();
  const works = before && before.tries < TRIES && now < before.at + LIFE;
  // Asked for twice by a bad line. It goes out once.
  if (works && now < before.at + 20 * SECOND) return before.outcome;
  // The last one is for all guests together: the same mail service sends every email of the house.
  const minutes = waitFor("code", visitor, 10, 60) || waitFor("code to", email, 5, 60) || waitFor("code", "all", 60, 60);
  if (minutes) return minutes;

  // Once more the same one, because the first email may only be late.
  const digits = works ? before.digits : String(randomInt(1e6)).padStart(6, "0");
  const outcome = deliver(email, digits);
  codes.set(email, { digits, at: now, tries: 0, outcome });
  return outcome;
}

async function deliver(email: string, digits: string): Promise<Outcome> {
  if (process.env.TRIAL) return "sent"; // only the live server sends emails
  if (await isNobodys(email)) return "nobody";
  const late = new Promise<never>((_, fail) => setTimeout(() => fail(new Error("no answer for 10 seconds")), 10 * SECOND));
  try {
    await Promise.race([sendCodeEmail(email, digits), late]);
    return "sent";
  } catch (error) {
    console.error("A code was not sent, the guest books without:", whyNotSent(error));
    return "down";
  }
}

// Only if it is sure: the domain isn't there, as in "gmial.con", or it takes no emails.
const dns = new promises.Resolver({ timeout: 2 * SECOND, tries: 1 });
async function isNobodys(email: string): Promise<boolean> {
  const gone = (domain: string) =>
    dns.resolveMx(domain).then(
      (hosts) => hosts.length > 0 && hosts.every(({ exchange }) => !exchange),
      (error) => error.code === "ENOTFOUND"
    );
  // If even gmail.com isn't there, the fault is on our side.
  return (await gone(email.split("@")[1])) && !(await gone("gmail.com"));
}
