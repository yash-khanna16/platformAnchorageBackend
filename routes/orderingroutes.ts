import { Router } from "express";
import { cart, checkCode, checkin, code, confirm, link, linkCheckin, linkFeedback, linkPhoto, menu, myStay, order, orders, photo, rate, request, snow, waiting } from "../controllers/orderingcontroller";
import { guestMealRoutes } from "./mealroutes";
const router = Router();

router.get("/menu", menu);
router.get("/snow", snow);
router.post("/cart", cart);
router.post("/order", order);
router.post("/request", request);
router.post("/confirm", confirm);
router.post("/code", code);
router.post("/code/check", checkCode);
router.get("/orders", orders);
router.post("/rate", rate);
router.get("/stay", myStay);
router.get("/checkin", waiting);
router.post("/checkin", checkin);
router.post("/checkin/photo", photo);
router.post("/link", link);
router.post("/link/photo", linkPhoto);
router.post("/link/checkin", linkCheckin);
router.post("/link/feedback", linkFeedback);
router.use("/meal", guestMealRoutes);

export default router;
