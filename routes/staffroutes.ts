import { Router } from "express";
import * as controller from "../controllers/staffcontroller";
import { gate, staffRules } from "../service/staff/access";
import { signedIn } from "../service/staff/login";
const router = Router();

// For people who are not signed in.
router.post("/forgot", controller.forgot);
router.post("/link", controller.readLink);
router.post("/password", controller.savePassword);

router.use(signedIn);
router.get("/me", controller.me);

// Manage Staff
router.use(gate(staffRules));
router.get("/people", controller.people);
router.post("/add", controller.add);
router.post("/change", controller.edit);
router.post("/newlink", controller.newLink);
router.post("/remove", controller.remove);

export default router;
