// The address that WhatsApp calls, /api/whatsapp/<word>. See service/messages/whatsapp.ts.
import { Request, Response } from "express";
import { takeIn } from "../service/messages/inbox";
import { isFromWhatsApp, isOurWord } from "../service/messages/whatsapp";

// Once, when the number is connected: WhatsApp asks whether this address is ours.
export const hello = (req: Request, res: Response) => {
  const { "hub.mode": mode, "hub.verify_token": word, "hub.challenge": challenge } = req.query;
  if (mode !== "subscribe" || !isOurWord(word)) return res.sendStatus(403);
  res.type("text/plain").send(String(challenge ?? ""));
};

// One after the other, in the order they come: "Yes" belongs to the photo before it. Whatever fails
// is answered with 500, and WhatsApp tells it again a little later. Nobody waits longer than a minute.
let before: Promise<unknown> = Promise.resolve();
const aMinute = () => new Promise((resolve) => setTimeout(resolve, 60 * 1000));

export const hear = async (req: Request, res: Response) => {
  const body = Buffer.isBuffer(req.body) ? req.body.toString() : null;
  if (body === null || !isFromWhatsApp(body, req.params.word, req.headers["x-hub-signature-256"])) return res.sendStatus(403);
  const mine = Promise.race([before, aMinute()]).then(() => takeIn(JSON.parse(body)));
  before = mine.catch(() => {});
  try {
    await mine;
    res.sendStatus(200);
  } catch (error) {
    console.error("Something from WhatsApp could not be taken in:", error);
    res.sendStatus(500);
  }
};
