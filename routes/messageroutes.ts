import { Router } from "express";
import {
  arrived,
  askForPhoto,
  fetchArrivals,
  fetchMessage,
  fetchTexts,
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

// The messages to guests, under /api/admin/messages. Who may open what: messageRules.
const router = Router();

// The page Arrivals
router.get("/fetchArrivals", fetchArrivals);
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
