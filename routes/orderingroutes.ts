import { Router } from "express";
import { cart, checkCode, code, confirm, menu, myStay, order, orders, rate } from "../controllers/orderingcontroller";
const router = Router();

router.get("/menu", menu);
router.post("/cart", cart);
router.post("/order", order);
router.post("/confirm", confirm);
router.post("/code", code);
router.post("/code/check", checkCode);
router.get("/orders", orders);
router.post("/rate", rate);
router.get("/stay", myStay);

export default router;
