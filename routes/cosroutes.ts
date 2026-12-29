import { Router } from "express";
import { fetchCheckinByRoom, fetchFeedbackCOS, insertFeedbackCOS, updateCheckinGuest } from "../controllers/coscontroller";
const router = Router();

// Check-in and the rating of a stay. Ordering is under /api/ordering.
router.get("/fetchFeedbackCOS", fetchFeedbackCOS)
router.post("/insertFeedbackCOS", insertFeedbackCOS)
router.post("/checkinGuest",updateCheckinGuest)
router.get("/fetchCheckInByBoom", fetchCheckinByRoom)

export default router;
