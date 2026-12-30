// What got stuck on a bad line can arrive half a minute later, and would undo what was saved in the
// meantime. So a page numbers what it sends, and what is older than its last one is left out. Mostly the
// page has given up on that one long ago. If not, it sends it again with a new number.
import { NextFunction, Request, Response } from "express";

const newest = new Map<string, number>(); // of every open page, its last number

export function inOrder(req: Request, res: Response, next: NextFunction) {
  const { page, turn } = req.body ?? {};
  if (typeof page !== "string" || page.length > 40 || !Number.isInteger(turn)) return next(); // does not count
  if (turn < (newest.get(page) ?? 0)) return res.status(409).send({ message: "Something newer is saved already." });
  if (newest.size > 5000) newest.clear(); // most of them were closed long ago
  newest.set(page, turn);
  next();
}
