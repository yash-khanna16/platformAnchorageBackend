import { Router } from "express";
import {
  addCar,
  addDriver,
  addMovement,
  deleteCar,
  deleteDriver,
  deleteMovementFromMovementId,
  deletePassengerFromMovement,
  editMovement,
  fetchAllCars,
  fetchAllDrivers,
  fetchavailableCars,
  fetchavailableDrivers,
  fetchMovementByBookingId,
  fetchMovevment,
  fetchEachPassenger,
  fetchChoices,
  chooseDriver,
  saveDriverPhone,
  fetchPlaces,
} from "../controllers/movementcontroller";
import { askOwnPassword } from "../service/staff/login";
const router = Router();

router.get("/fetchMovement", fetchMovevment);
router.post("/addMovement", addMovement);
router.post("/editMovement", editMovement);
router.get("/fetchAvailableCars", fetchavailableCars);
router.get("/fetchAvailableDrivers", fetchavailableDrivers);
router.post("/addCar", addCar);
router.get("/deleteCar", deleteCar);
router.post("/addDriver", addDriver);
router.get("/deleteDriver", deleteDriver);
router.post("/saveDriverPhone", saveDriverPhone);
router.get("/fetchChoices", fetchChoices);
router.post("/chooseDriver", chooseDriver);
router.get("/fetchPlaces", fetchPlaces);
router.get("/deletePassengerFromMovement", askOwnPassword("/api/movement/deletePassengerFromMovement", "passengerid"), deletePassengerFromMovement);
router.get("/fetchAllCars", fetchAllCars);
router.get("/fetchAllDrivers", fetchAllDrivers);
router.get("/deleteMovementFromMovementId", askOwnPassword("/api/movement/deleteMovementFromMovementId", "movementid"), deleteMovementFromMovementId);
router.get("/fetchEachPassenger", fetchEachPassenger);
router.get("/fetchMovementByBookingId", fetchMovementByBookingId);
router.get("/fetchEachPassenger", fetchEachPassenger);

export default router;
