import { Router } from "express";
import * as controller from "../controllers/staffcontroller";
import { gate, staffRules } from "../service/staff/access";
import { signedIn } from "../service/staff/login";
const router = Router();

// For people who are not signed in.
router.post("/forgot", controller.forgot);
router.post("/link", controller.readLink);
router.post("/password", controller.savePassword);
router.post("/meallink", controller.readMealLink);

router.use(signedIn);
router.get("/me", controller.me);

// Manage Staff
router.use(gate(staffRules));
router.get("/people", controller.people);
router.post("/add", controller.add);
router.post("/change", controller.edit);
router.post("/newlink", controller.newLink);
router.post("/remove", controller.remove);
router.get("/caretakers", controller.caretakers);
router.post("/caretakers/add", controller.addCaretaker);
router.post("/caretakers/change", controller.renameCaretaker);
router.post("/caretakers/newlink", controller.renewMealLink);
router.post("/caretakers/remove", controller.removeCaretaker);

export default router;
