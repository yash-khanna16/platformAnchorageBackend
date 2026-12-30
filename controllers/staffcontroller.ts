// Staff logins. Signing in is /loginAdmin, everything else is under /api/staff.
//
// As in the ordering: a refusal that can happen to anybody answers 200 with `ok: false` and a
// `reason`. 400 means that something typed is not right, with words for the screen.
import { Request, Response } from "express";
import { BadInput } from "../service/ordering/errors";
import { whyNotSent } from "../service/ordering/mail";
import * as care from "../service/staff/caretakers";
import { choosePassword, isAging, isEmail, MIN_PASSWORD, plainEmail, sendForgottenLink, signIn, tokenFor, typedPassword, whoseLink } from "../service/staff/login";
import { refuse } from "../service/staff/access";
import { addPerson, changePerson, checkAccess, checkEmail, checkName, NoLongerOwner, readPeople, removePerson, sendNewLink } from "../service/staff/people";

const answer = (work: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    res.status(200).send(await work(req, res));
  } catch (error) {
    if (error instanceof BadInput) return res.status(400).send({ message: error.message });
    if (error instanceof NoLongerOwner) return refuse(res, "closed");
    console.error(`${req.method} ${req.baseUrl}${req.path} failed:`, error);
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};

// The same words for a wrong email and a wrong password, so that nobody can find out who has a login.
export const loginAdmin = answer(async (req, res) => {
  const done = await signIn(plainEmail(req.headers.email), typedPassword(req));
  if (done.ok) return done;
  res.status(done.reason === "wait" ? 429 : 401);
  return { message: done.reason === "wait" ? "Too many wrong tries. Please wait 15 minutes." : "Wrong email or password" };
});

const linkOf = (req: Request) => (typeof req.body?.link === "string" ? req.body.link.slice(0, 100) : "");

export const forgot = answer(async (req) => {
  const email = plainEmail(req.body?.email);
  if (!isEmail(email)) throw new BadInput("This is not a full email address. If you sign in with it, ask your manager for a link.");
  sendForgottenLink(email).catch((error) => console.error("A link for a forgotten password could not be sent:", whyNotSent(error)));
  return { ok: true };
});
export const readLink = answer((req) => whoseLink(linkOf(req)));
export const savePassword = answer(async (req) => {
  const { password } = req.body ?? {};
  if (typeof password !== "string" || password.length < MIN_PASSWORD) throw new BadInput(`Use at least ${MIN_PASSWORD} characters.`);
  if (password.length > 200) throw new BadInput("This password is too long.");
  return choosePassword(linkOf(req), password);
});

// The guest app asks before a phone takes over a caretaker's link.
export const readMealLink = answer(async (req) => ({ ok: !!(await care.whoseMealLink(linkOf(req))) }));

// What the person may do, and a new token when theirs is more than a day old or no longer fits.
export const me = answer(async (req, res) => {
  const { staff } = res.locals;
  return { access: staff.access, ...(isAging(req.headers.token, staff) ? { token: tokenFor(staff) } : {}) };
});

// ---- Manage Staff

// Emails of logins stay just as they are saved. Some older ones may have capital letters.
const whom = (req: Request) => {
  if (typeof req.body?.email !== "string" || !req.body.email) throw new BadInput("The person is missing.");
  return req.body.email as string;
};

export const people = answer((_req, res) => readPeople(res.locals.staff));
export const add = answer((req, res) => addPerson(res.locals.staff, checkEmail(req.body?.email), checkName(req.body?.name), checkAccess(req.body?.access, res.locals.staff)));
export const edit = answer((req, res) => {
  const { name, access, was } = req.body ?? {};
  if (typeof was?.name !== "string" || !Array.isArray(was.access)) throw new BadInput("The person is missing.");
  const before = was.access.map(String);
  return changePerson(res.locals.staff, whom(req), { name: checkName(name), access: checkAccess(access, res.locals.staff, before) }, { name: was.name, access: before });
});
export const newLink = answer((req, res) => sendNewLink(res.locals.staff, whom(req)));
export const remove = answer((req, res) => removePerson(res.locals.staff, whom(req)));

const which = (req: Request) => {
  if (typeof req.body?.id !== "string" || !req.body.id) throw new BadInput("The caretaker is missing.");
  return req.body.id as string;
};

export const caretakers = answer(() => care.readCaretakers());
export const addCaretaker = answer((req, res) => care.addCaretaker(res.locals.staff, checkName(req.body?.name)));
export const renameCaretaker = answer((req, res) => care.renameCaretaker(res.locals.staff, which(req), checkName(req.body?.name)));
export const renewMealLink = answer((req, res) => care.renewMealLink(res.locals.staff, which(req)));
export const removeCaretaker = answer((req, res) => care.removeCaretaker(res.locals.staff, which(req)));
