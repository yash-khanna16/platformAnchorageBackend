import { Router } from "express";
import {
  arrived,
  askForPhoto,
  checkNumber,
  fetchArrivals,
  fetchGuest,
  fetchMessage,
  fetchTexts,
  fetchWaiting,
  noteByHand,
  quiet,
  remove,
  save,
  saveNumber,
  send,
  setting,
  tryOut,
  turn,
} from "../controllers/messagecontroller";
import { inOrder } from "../service/inOrder";

// The messages to guests, under /api/admin/messages. Who may open what: messageRules.
const router = Router();
router.use(inOrder); // only what the page numbers, see service/inOrder.ts

// Every page of the staff app
router.get("/fetchWaiting", fetchWaiting);
router.get("/checkNumber", checkNumber);

// The page Arrivals, and one guest
router.get("/fetchArrivals", fetchArrivals);
router.get("/fetchGuest", fetchGuest);
router.get("/fetchMessage", fetchMessage);
router.post("/send", send);
router.post("/noteByHand", noteByHand);
router.post("/arrived", arrived);
router.post("/askForPhoto", askForPhoto);
router.post("/saveNumber", saveNumber);
router.post("/quiet", quiet);

// The page Messages
router.get("/fetchTexts", fetchTexts);
router.post("/tryText", tryOut);
router.post("/saveText", save);
router.post("/switchText", turn);
router.post("/deleteText", remove);
router.post("/changeSetting", setting);

export default router;
