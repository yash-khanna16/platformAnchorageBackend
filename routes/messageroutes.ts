import { Router } from "express";
import { arrived, askForPhoto, byItself, fetchArrivals, fetchMessage, noteByHand, quiet, saveNumber, send } from "../controllers/messagecontroller";

// The page Arrivals and the messages to guests, under /api/admin/messages. Who may open what: messageRules.
const router = Router();

router.get("/fetchArrivals", fetchArrivals);
router.post("/arrived", arrived);
router.post("/askForPhoto", askForPhoto);
router.post("/saveNumber", saveNumber);
router.get("/fetchMessage", fetchMessage);
router.post("/noteByHand", noteByHand);
router.post("/send", send);
router.post("/quiet", quiet);
router.post("/byItself", byItself);

export default router;
