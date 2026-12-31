// How often one internet connection may try something. Kept in memory: a restart forgets it.
import type { Request } from "express";

const MINUTE = 60 * 1000;
const tries = new Map<string, { times: number[]; until: number }>();

// 0 if this try is fine, otherwise the minutes to wait.
export function waitFor(what: string, visitor: string, most: number, minutes: number): number {
  const key = `${what} ${visitor}`;
  const now = Date.now();
  const times = (tries.get(key)?.times ?? []).filter((time) => time > now - minutes * MINUTE);
  if (times.length >= most) return Math.ceil((times[0] + minutes * MINUTE - now) / MINUTE);
  tries.set(key, { times: [...times, now], until: now + minutes * MINUTE });
  return 0;
}

setInterval(() => tries.forEach(({ until }, key) => until < Date.now() && tries.delete(key)), 10 * MINUTE).unref();

// nginx passes on the visitor's address. The last one in the list is the one nginx saw itself.
export function visitorOf(req: Request): string {
  const passed = req.headers["x-real-ip"] ?? req.headers["x-forwarded-for"];
  return String(passed ?? req.socket.remoteAddress).split(",").pop()!.trim();
}
