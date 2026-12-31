// The page Manage Staff: who has a login, and what they may do. Only for full access.
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import pool, { withTransaction } from "../../db";
import { hangUp } from "../../socket";
import { addToAuditLogs } from "../../models/queries";
import { BadInput } from "../ordering/errors";
import { sendPasswordLink, whyNotSent } from "../ordering/mail";
import { isFull, isMain, PAGES, TICKS } from "./access";
import { INVITATION, isEmail, makeLink, newSession, noPassword, plainEmail, Staff } from "./login";

type Db = Pick<PoolClient, "query">;

// A refusal that the screen explains, in place of an error.
export type Refused = { ok: false; reason: "taken" | "changed" | "gone" | "yourself" | "owner" };
export const refused = (reason: Refused["reason"]): Refused => ({ ok: false, reason });

// Whoever asks was an owner a moment ago, and is none any more.
export class NoLongerOwner extends Error {}

// One change at a time, and only while whoever asks still has full access.
const change = <T>(me: Staff, work: (db: Db) => Promise<T>) =>
  withTransaction(async (db) => {
    const { rows } = await db.query("SELECT email FROM admin WHERE 'full' = ANY (access) ORDER BY email FOR UPDATE");
    if (!rows.some(({ email }) => email === me.email)) throw new NoLongerOwner();
    return work(db);
  });

// The audit log keeps every change, with the name of the person where it has the names of guests.
export const log = (db: Db, me: Staff, what: string, email: string, name: string | null) =>
  db.query(addToAuditLogs, [randomUUID(), new Date(), me.email, `/api/staff/${what}`, name ? `${name} (${email})` : email, ""]);

export function checkName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > 60) throw new BadInput("Enter a name.");
  return name;
}

// Everybody with full access manages the staff. Only the main owner manages the other owners, and
// nobody the main owner. Which login that is, is set in the database and nowhere else.
const mayManage = (me: Staff, access: string[]) => !access.includes("main") && (isMain(me) || !access.includes("full"));

// Full access, view only, or at least one page. Always in the same order, so that two lists can be compared.
export function checkAccess(value: unknown, me: Staff, was: string[] = []): string[] {
  if (!mayManage(me, was)) return was; // an owner who types their own name
  if (!Array.isArray(value)) throw new BadInput("The access is missing.");
  if (isMain(me) && value.includes("full")) return ["full"];
  if (value.includes("view")) return ["view"];
  if (!PAGES.some((page) => value.includes(page))) throw new BadInput("Tick at least one page.");
  return TICKS.filter((tick) => value.includes(tick));
}

export function checkEmail(value: unknown): string {
  const email = plainEmail(value);
  if (!isEmail(email)) throw new BadInput("This is not a full email address.");
  return email;
}

export async function readPeople(me: Staff) {
  const { rows } = await pool.query("SELECT email, name, access, last_seen, invited_at FROM admin");
  const label = (one: Staff) => (one.name || one.email).toLowerCase();
  return (rows as Staff[])
    .sort((a, b) => Number(b.email === me.email) - Number(a.email === me.email) || label(a).localeCompare(label(b)))
    .map(({ email, name, access, last_seen, invited_at }) => ({ email, name: name ?? "", access, last_seen, invited_at, you: email === me.email }));
}

// The email is sent after the change is saved. If it can't go out, the link still works.
async function invite(email: string, name: string, link: string, kind: "invitation" | "new") {
  if (!isEmail(email)) return { ok: true as const, link, sent: false }; // some older logins are no real address
  let timer: NodeJS.Timeout | undefined;
  const tooLong = new Promise((_, fail) => (timer = setTimeout(() => fail(new Error("the mail server did not answer")), 15_000)));
  try {
    await Promise.race([sendPasswordLink(email, name, link, kind), tooLong]);
    return { ok: true as const, link, sent: true };
  } catch (error) {
    console.error("A link for a staff login could not be sent:", whyNotSent(error));
    return { ok: true as const, link, sent: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function addPerson(me: Staff, email: string, name: string, access: string[]) {
  const password = await noPassword();
  const link = await change(me, async (db) => {
    const taken = await db.query("SELECT 1 FROM admin WHERE lower(trim(email)) = $1", [email]);
    if (taken.rows.length > 0) return null;
    // The role is only for versions of the staff app and the server from before December 2026.
    await db.query(
      "INSERT INTO admin (email, name, access, password, session, role, invited_at) VALUES ($1, $2, $3, $4, $5, 'admin', now())",
      [email, name, access, password, newSession()]
    );
    await log(db, me, "add", email, name);
    return makeLink(email, INVITATION, db);
  });
  if (!link) return refused("taken");
  return invite(email, name, link, "invitation");
}

// `was` is what the screen showed before. If it is out of date, nobody's work gets lost.
export async function changePerson(me: Staff, email: string, now: { name: string; access: string[] }, was: { name: string; access: string[] }) {
  if (email !== me.email && !mayManage(me, was.access)) return refused("owner");
  const done = await change(me, async (db) => {
    const { rowCount } = await db.query(
      "UPDATE admin SET name = $2, access = $3 WHERE email = $1 AND coalesce(name, '') = $4 AND access = $5",
      [email, now.name, now.access, was.name, was.access]
    );
    if (rowCount) {
      await log(db, me, "change", email, now.name);
      return { ok: true as const };
    }
    const { rows } = await db.query("SELECT 1 FROM admin WHERE email = $1", [email]);
    return refused(rows.length > 0 ? "changed" : "gone");
  });
  if (done.ok && String(now.access) !== String(was.access)) hangUp(email); // the screen asks again at once, and finds out what is open now
  return done;
}

// The old password stops working, and whoever is signed in with it is signed out. With an owner
// both stay good until the link is used, so that nobody can lock an owner out.
export async function sendNewLink(me: Staff, email: string) {
  if (email === me.email) return refused("yourself");
  const password = await noPassword();
  const person = await change(me, async (db) => {
    const { rows } = await db.query("SELECT * FROM admin WHERE email = $1", [email]);
    if (!rows[0]) return refused("gone");
    if (!mayManage(me, rows[0].access)) return refused("owner");
    await db.query("DELETE FROM staff_links WHERE email = $1", [email]);
    if (!isFull(rows[0])) {
      await db.query("UPDATE admin SET password = $2, session = $3, invited_at = now() WHERE email = $1", [email, password, newSession()]);
    }
    await log(db, me, "newlink", email, rows[0].name);
    return { ...(rows[0] as Staff), link: await makeLink(email, INVITATION, db) };
  });
  if ("reason" in person) return person;
  if (!isFull(person)) hangUp(email);
  return invite(email.trim(), person.name ?? "", person.link, person.last_seen ? "new" : "invitation");
}

export async function removePerson(me: Staff, email: string) {
  const done = await change(me, async (db) => {
    const { rows } = await db.query("SELECT name, access FROM admin WHERE email = $1", [email]);
    if (!rows[0]) return { ok: true as const };
    if (!mayManage(me, rows[0].access)) return refused("owner");
    await db.query("DELETE FROM staff_links WHERE email = $1", [email]);
    await db.query("DELETE FROM admin WHERE email = $1", [email]);
    await log(db, me, "remove", email, rows[0].name);
    return { ok: true as const };
  });
  if (done.ok) hangUp(email);
  return done;
}
