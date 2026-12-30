// Staff logins: who somebody is, signing in, and links to choose a password.
//
// The login token only says who somebody is. What they may do is read from the database on every
// request, so a change or a removal counts at once, on every phone and computer.
import bcrypt from "bcrypt";
import { createHash, randomBytes } from "crypto";
import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import type { PoolClient } from "pg";
import pool, { withTransaction } from "../../db";
import { logDeletion } from "../guestservice";
import { sendPasswordLink } from "../ordering/mail";
import { isViewer, refuse } from "./access";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type Staff = {
  email: string;
  name: string | null;
  password: string;
  role: string;
  access: string[];
  session: string | null;
  last_seen: Date | null;
  invited_at: Date | null;
};
type Db = Pick<PoolClient, "query">;

const secret = () => process.env.JWT_SECRET_KEY as string;
export const plainEmail = (email: unknown) => (typeof email === "string" ? email.trim().toLowerCase() : "");
export const isEmail = (email: string) => email.length <= 200 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email);
const findByEmail = async (email: string, db: Db = pool): Promise<Staff | undefined> =>
  (await db.query("SELECT * FROM admin WHERE lower(trim(email)) = $1", [plainEmail(email)])).rows[0];

// ---- Tokens

// 30 days without use sign a phone or computer out: whoever uses the staff app gets a new token every day.
const TOKEN_LASTS = "30d";
const RENEW_AFTER = DAY;

// Tokens from before December 2026 have no end. They work until this day, and are exchanged like
// all others when their owner uses the staff app. After it, this line and its use can go.
const OLD_TOKENS_END = Date.parse("2027-02-01T00:00:00+05:30");

type Token = { email: string; role?: string; viewer?: true; session?: string; check?: boolean; iat: number; exp?: number };

// The role is only for versions of the staff app and the server from before December 2026. They don't
// know view only, so with that a login has no role, and they take the person for signed out.
export const tokenFor = ({ email, role, session, access }: Staff) =>
  jwt.sign({ email, ...(isViewer({ access }) ? { viewer: true } : { role }), ...(session ? { session } : {}) }, secret(), { expiresIn: TOKEN_LASTS });

function readToken(token: unknown): Token | null {
  if (typeof token !== "string" || !token) return null;
  try {
    const read = jwt.verify(token, secret()) as Token;
    if (!read.email || !(read.role || read.viewer)) return null; // a guest's
    return read.exp || Date.now() < OLD_TOKENS_END ? read : null;
  } catch {
    return null;
  }
}

// Also when somebody got view only since, or has more again.
export const isAging = (token: unknown, staff: Staff) => {
  const read = readToken(token);
  return !!read && (!read.exp || Date.now() - read.iat * 1000 > RENEW_AFTER || !!read.viewer !== isViewer(staff));
};

// Null: signed out. Throws when the database does not answer, which says nothing about the person.
export async function whoIs(token: unknown): Promise<Staff | null> {
  const read = readToken(token);
  if (!read) return null;
  const { rows } = await pool.query("SELECT * FROM admin WHERE email = $1", [read.email]);
  const staff: Staff | undefined = rows[0];
  if (!staff || staff.session !== (read.session ?? null)) return null;
  if (!read.check) noteSeen(staff); // the checks of a release are not the person
  return staff;
}

// At most every five minutes, and not while a release is tested beside the live server.
export const isTimeToNote = (last_seen: Date | null) => !process.env.TRIAL && (!last_seen || Date.now() - last_seen.getTime() >= 5 * MINUTE);

function noteSeen({ email, last_seen }: Staff) {
  if (!isTimeToNote(last_seen)) return;
  pool.query("UPDATE admin SET last_seen = now() WHERE email = $1", [email]).catch((error: unknown) => console.error("Could not note who was seen:", error));
}

export async function signedIn(req: Request, res: Response, next: NextFunction) {
  try {
    const staff = await whoIs(req.headers.token);
    if (!staff) return refuse(res, "signed-out");
    res.locals.staff = staff;
  } catch (error) {
    console.error("Could not look up a staff login:", error);
    return res.status(503).send({ message: "The server is busy. Please try again." });
  }
  next();
}

// ---- Tries

// Counts tries per login, in memory. A try is counted before it is checked, so that many at the
// same moment can't slip through.
function limit(most: number, wait: number) {
  const tries = new Map<string, { count: number; until: number }>();
  return {
    // False: this login has to wait.
    count(key: string) {
      const now = Date.now();
      const before = tries.get(key);
      const count = before && before.until > now ? before.count : 0;
      if (count >= most) return false;
      tries.delete(key); // so that the newest stand at the end
      tries.set(key, { count: count + 1, until: now + wait });
      if (tries.size > 10_000) tries.delete(tries.keys().next().value as string);
      return true;
    },
    isUsedUp: (key: string) => (tries.get(key)?.count ?? 0) >= most,
    forget: (key: string) => tries.delete(key),
    // When the server itself failed, the try was not a wrong one.
    giveBack(key: string) {
      const now = tries.get(key);
      if (now) now.count--;
    },
  };
}
const signIns = limit(5, 15 * MINUTE);
const deletions = limit(5, 15 * MINUTE);
const forgotten = limit(3, HOUR);

// ---- Passwords

export const newPassword = (password: string) => bcrypt.hash(password, 10);
export const noPassword = () => newPassword(randomBytes(32).toString("hex"));
export const newSession = () => randomBytes(12).toString("base64url");

// Compared when there is no such login, so that the answer takes just as long.
const nobody = noPassword();

export type SignIn = { ok: true; token: string; access: string[] } | { ok: false; reason: "wrong" | "wait" };

export async function signIn(email: string, password: string): Promise<SignIn> {
  const key = plainEmail(email);
  if (!signIns.count(key)) return { ok: false, reason: "wait" };
  const staff = await findByEmail(key).catch((error) => {
    signIns.giveBack(key);
    throw error;
  });
  const right = await bcrypt.compare(password, staff?.password ?? (await nobody));
  if (!staff || !right) return { ok: false, reason: signIns.isUsedUp(key) ? "wait" : "wrong" };
  signIns.forget(key);
  noteSeen(staff);
  return { ok: true, token: tokenFor(staff), access: staff.access };
}

// Headers only carry plain letters, so the staff app sends the password encoded as well.
// Versions from before December 2026 send it as it is.
export function typedPassword({ headers }: Request): string {
  try {
    if (typeof headers["own-password"] === "string") return decodeURIComponent(headers["own-password"]);
  } catch {}
  return typeof headers.password === "string" ? headers.password : "";
}

// Belongs to a route that deletes. Asks for the person's own password and writes down what goes.
// `idHeader` names what is being deleted.
export function askOwnPassword(endpoint: string, idHeader: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const staff: Staff = res.locals.staff;
    const wait = () => res.status(429).send({ message: "Too many wrong tries. Please wait 15 minutes." });
    try {
      if (!deletions.count(staff.email)) return wait();
      if (!(await bcrypt.compare(typedPassword(req), staff.password ?? (await nobody)))) {
        return deletions.isUsedUp(staff.email) ? wait() : res.status(400).send({ message: "Wrong password. Use the one you sign in with." });
      }
      deletions.forget(staff.email);
      await logDeletion({ user: staff.email, id: req.headers[idHeader] as string, endpoint });
    } catch (error) {
      console.error("Could not check a deletion:", error);
      return res.status(500).send({ message: "Something went wrong, Please try again!" });
    }
    next();
  };
}

// ---- Links to choose a password

export const INVITATION = 7 * DAY;
const FORGOTTEN = HOUR;
export const MIN_PASSWORD = 10;

// Only letters and digits, because some phones leave out a dash that stands at the end of a link.
export const newLink = () => randomBytes(24).toString("base64url").replace(/[-_]/g, "0");
export const fingerprint = (link: string) => createHash("sha256").update(link).digest("hex");
const linkTo = (link: string) => new URL(`/admin/password?link=${link}`, process.env.STAFF_APP_URL).href;

export async function makeLink(email: string, lasts: number, db: Db = pool): Promise<string> {
  const link = newLink();
  await db.query("DELETE FROM staff_links WHERE ends_at < now()");
  await db.query("INSERT INTO staff_links (hash, email, ends_at) VALUES ($1, $2, $3)", [fingerprint(link), email, new Date(Date.now() + lasts)]);
  return linkTo(link);
}

// Opening a link doesn't use it up: mail programs and WhatsApp open links by themselves.
export async function whoseLink(link: string) {
  const { rows } = await pool.query(
    "SELECT a.email, a.name FROM staff_links l JOIN admin a ON a.email = l.email WHERE l.hash = $1 AND l.ends_at > now()",
    [fingerprint(link)]
  );
  return rows[0] ? { ok: true, email: rows[0].email, name: rows[0].name ?? "" } : { ok: false, reason: "dead" };
}

// The new password signs this person out everywhere else, and ends their other links.
export async function choosePassword(link: string, password: string): Promise<SignIn | { ok: false; reason: "dead" }> {
  const hashed = await newPassword(password);
  const staff = await withTransaction(async (db): Promise<Staff | undefined> => {
    const used = await db.query("DELETE FROM staff_links WHERE hash = $1 AND ends_at > now() RETURNING email", [fingerprint(link)]);
    if (!used.rows[0]) return undefined;
    const { email } = used.rows[0];
    await db.query("DELETE FROM staff_links WHERE email = $1", [email]);
    const { rows } = await db.query(
      "UPDATE admin SET password = $2, session = $3, invited_at = NULL, last_seen = now() WHERE email = $1 RETURNING *",
      [email, hashed, newSession()]
    );
    return rows[0];
  });
  if (!staff) return { ok: false, reason: "dead" };
  signIns.forget(plainEmail(staff.email));
  deletions.forget(staff.email);
  return { ok: true, token: tokenFor(staff), access: staff.access };
}

// For "Forgot password?". The answer on the screen is the same for every address, so this only
// says in the server's own log what happened.
export async function sendForgottenLink(email: string) {
  if (!forgotten.count(plainEmail(email))) return;
  const staff = await findByEmail(email);
  if (!staff || !isEmail(staff.email.trim())) return;
  await sendPasswordLink(staff.email.trim(), staff.name ?? "", await makeLink(staff.email, FORGOTTEN), "forgotten");
}
