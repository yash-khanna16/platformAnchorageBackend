// Caretakers open today's meal list with a personal link, and nothing else. They have no email and
// no password: whoever has the link is let in. It stops working with a new link, when the caretaker
// is removed, and after 30 days without use.
import { randomUUID } from "crypto";
import { NextFunction, Request, Response } from "express";
import type { PoolClient } from "pg";
import pool, { withTransaction } from "../../db";
import { APP } from "../ordering/mail";
import { refuse } from "./access";
import { fingerprint, isTimeToNote, newLink, Staff } from "./login";
import { log, refused } from "./people";

type Caretaker = { id: string; name: string; last_seen: Date | null };

const linkTo = (link: string) => `${APP}/meals/${link}`;

export async function whoseMealLink(link: string): Promise<Caretaker | undefined> {
  const { rows } = await pool.query(
    "SELECT id, name, last_seen FROM caretakers WHERE link_hash = $1 AND coalesce(last_seen, linked_at) > now() - interval '30 days'",
    [fingerprint(link)]
  );
  return rows[0];
}

// Goes in front of the routes for caretakers. It asks every time, so a change on Manage Staff
// counts at once, also on a phone where the list is open.
export async function caretakerOnly(req: Request, res: Response, next: NextFunction) {
  try {
    const link = String(req.headers.caretaker ?? "");
    const caretaker = await whoseMealLink(link);
    if (!caretaker) return refuse(res, "signed-out");
    res.locals.caretaker = { id: caretaker.id, name: caretaker.name };
    if (isTimeToNote(caretaker.last_seen)) {
      pool
        .query("UPDATE caretakers SET last_seen = now() WHERE link_hash = $1", [fingerprint(link)])
        .catch((error: unknown) => console.error("Could not note which caretaker was seen:", error));
    }
  } catch (error) {
    console.error("Could not look up a caretaker:", error);
    return res.status(503).send({ message: "The server is busy. Please try again." });
  }
  next();
}

// ---- Manage Staff

const note = (db: PoolClient, me: Staff, what: string, name: string) => log(db, me, `caretakers/${what}`, "caretaker", name);

export async function readCaretakers(): Promise<Caretaker[]> {
  return (await pool.query("SELECT id, name, last_seen FROM caretakers ORDER BY lower(name), id")).rows;
}

export const addCaretaker = (me: Staff, name: string) =>
  withTransaction(async (db) => {
    const link = newLink();
    await db.query("INSERT INTO caretakers (id, name, link_hash) VALUES ($1, $2, $3)", [randomUUID(), name, fingerprint(link)]);
    await note(db, me, "add", name);
    return { ok: true as const, link: linkTo(link) };
  });

export const renameCaretaker = (me: Staff, id: string, name: string) =>
  withTransaction(async (db) => {
    const { rowCount } = await db.query("UPDATE caretakers SET name = $2 WHERE id = $1", [id, name]);
    if (!rowCount) return refused("gone");
    await note(db, me, "change", name);
    return { ok: true as const };
  });

export const renewMealLink = (me: Staff, id: string) =>
  withTransaction(async (db) => {
    const link = newLink();
    const { rows } = await db.query(
      "UPDATE caretakers SET link_hash = $2, linked_at = now(), last_seen = NULL WHERE id = $1 RETURNING name",
      [id, fingerprint(link)]
    );
    if (!rows[0]) return refused("gone");
    await note(db, me, "newlink", rows[0].name);
    return { ok: true as const, link: linkTo(link) };
  });

export const removeCaretaker = (me: Staff, id: string) =>
  withTransaction(async (db) => {
    const { rows } = await db.query("DELETE FROM caretakers WHERE id = $1 RETURNING name", [id]);
    if (rows[0]) await note(db, me, "remove", rows[0].name);
    return { ok: true as const };
  });
