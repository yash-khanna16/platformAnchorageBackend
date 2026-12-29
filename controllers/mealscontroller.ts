// The daily meal list: the front desk under /api/admin/meals, guests at the buffet under
// /api/ordering/meal, and caretakers under /api/meals.
import { Request, Response } from "express";
import { staffFromToken } from "../middlewares/stafftoken";
import { askDesk, come, mealNow, readAnswer, stopAsking, undoCome } from "../service/meals/buffet";
import { LateTick, readToday, saveTicks } from "../service/meals/caretaker";
import { answerRequest, readDesk, readNews, setCame, setPlates, tellKitchen, untellKitchen } from "../service/meals/desk";
import { Meal, MEALS } from "../service/meals/times";
import { BadInput } from "../service/ordering/errors";
import { answer, roomOf, text } from "./orderingcontroller";

function dayIn(value: unknown): string {
  const day = text(value, "The day", 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) throw new BadInput("The day is missing.");
  return day;
}
function mealIn(value: unknown): Meal {
  if (!MEALS.includes(value as Meal)) throw new BadInput("The meal is missing.");
  return value as Meal;
}
function yesOrNo(value: unknown, what: string): boolean {
  if (typeof value !== "boolean") throw new BadInput(`${what} is missing.`);
  return value;
}
function listOf<T>(value: unknown, what: string, read: (one: any) => T): T[] {
  if (!Array.isArray(value) || value.length > 1000) throw new BadInput(`${what} are missing.`);
  return value.map(read);
}
const count = (value: unknown) => {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 999) throw new BadInput("The number of plates has to be a whole number.");
  return value as number;
};
const platesIn = (one: any) => ({ booking_id: text(one?.booking_id, "The guest"), veg: count(one?.veg), nonveg: count(one?.nonveg) });

// ---- The front desk

const by = (req: Request) => staffFromToken(req.headers.token)?.email ?? "staff";

export const fetchDay = answer((req) => readDesk(dayIn(req.headers.day)));
export const fetchNews = answer(() => readNews());
export const plates = answer(({ body }) =>
  setPlates(dayIn(body?.day), listOf(body?.plates, "The plates", (one) => ({ ...platesIn(one), meal: mealIn(one?.meal) })))
);
export const informed = answer((req) => {
  const { day, meal, informed, seen } = req.body ?? {};
  return yesOrNo(informed, "The tick")
    ? tellKitchen(dayIn(day), mealIn(meal), listOf(seen, "The plates", platesIn), by(req))
    : untellKitchen(dayIn(day), mealIn(meal));
});
export const came = answer((req) => {
  const { day, meal, booking_id, came } = req.body ?? {};
  return setCame(dayIn(day), mealIn(meal), text(booking_id, "The guest"), yesOrNo(came, "The tick"), by(req));
});
export const answerGuest = answer((req) => answerRequest(text(req.body?.id, "The question"), yesOrNo(req.body?.add, "The answer"), by(req)));

// ---- Guests

const whoIn = (req: Request) => ({
  room: roomOf(req),
  person: text(req.body?.person, "The guest"),
  phone: text(req.body?.phone, "The phone", 80),
});

export const guestMeal = answer(() => mealNow());
export const guestCame = answer((req) => come(whoIn(req)));
export const guestUndo = answer((req) => undoCome(whoIn(req)));
export const guestAsk = answer((req) => {
  const kind = req.body?.kind;
  if (kind !== "veg" && kind !== "nonveg") throw new BadInput("Choose veg or non-veg.");
  return askDesk(whoIn(req), kind);
});
export const guestAnswer = answer((req) => readAnswer(text(req.body?.id, "The question")));
export const guestStop = answer((req) => stopAsking(text(req.body?.id, "The question")));

// ---- Caretakers. `res.locals.caretaker` is filled in by the check in front of these.

export const today = answer(() => readToday());
export const ticks = answer((req: Request, res: Response) => {
  const { id, name } = res.locals.caretaker;
  const read = (one: any): LateTick => {
    if (typeof one?.ago !== "number" || !(one.ago >= 0)) throw new BadInput("The time of the tick is missing.");
    return { meal: mealIn(one?.meal), id: text(one?.id, "The guest"), came: yesOrNo(one?.came, "The tick"), ago: one.ago };
  };
  return saveTicks(dayIn(req.body?.day), listOf(req.body?.ticks, "The ticks", read), `${name} (caretaker ${id})`);
});
