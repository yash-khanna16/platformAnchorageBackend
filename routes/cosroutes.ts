import { Router } from "express";
import { fetchFeedbackCOS, insertFeedbackCOS } from "../controllers/coscontroller";
const router = Router();

// The rating of a stay. Check-in and ordering are under /api/ordering.
router.get("/fetchFeedbackCOS", fetchFeedbackCOS)
router.post("/insertFeedbackCOS", insertFeedbackCOS)

export default router;
