import { Router } from "express";
import * as controller from "../controllers/guestcontroller";
import { askDeletePassword } from "../middlewares/middleware";
const router = Router();

router.get("/getGuests", controller.getAllGuests);
router.get("/searchAllGuest", controller.searchAllGuests);
router.post("/addGuests", controller.addNewGuests);
router.get("/getReserv", controller.getReserv);
router.post("/addBooking", controller.addBooking);
router.post("/editBooking", controller.editBooking);
router.post("/getAvailableRooms", controller.getAvailableRooms);
// router.get("/getThisRooms",getThisRooms);
router.get("/deleteBooking", askDeletePassword("/api/admin/deleteBooking", "bookingid"), controller.deleteBooking);
// router.post('/findConflict',findConflict);
router.get("/instantAvailableRooms", controller.instantAvailableRooms);
router.post("/addRoom", controller.addRoom);
router.post("/deleteRoom", controller.deleteRoom);
router.post("/editEmailTempalate", controller.editEmailTemplate);
router.get("/getEmailTemplate", controller.getEmailTemplate);
router.post("/updateMeals", controller.updateMeals);
router.get("/fetchMealsByDate", controller.fetchMealsByDate);
router.get("/fetchMealsByBookingId", controller.fetchMealsByBookingId);
router.get("/fetchOccupancyByBooking", controller.fetchOccupancyByBookingId);
router.get("/fetchBookingLogs",controller.getBookingLogs)
router.get("/fetchAuditLog",controller.getAuditLogs)
router.get("/fetchAllFeedback",controller.fetchAllFeedback)
router.get("/countLowRatings", controller.countLowRatings);
router.post("/followUpLowRating", controller.followUpLowRating);
router.post("/getMigrationRooms",controller.getMigrationRooms)
router.get("/getAllRooms", controller.getAllRooms);
router.get("/getSignedDocumentUrl", controller.getSignedDocumentUrl);


export default router;
