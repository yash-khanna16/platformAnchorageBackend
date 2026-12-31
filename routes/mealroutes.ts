import { Router } from "express";
import * as controller from "../controllers/mealscontroller";
import { inOrder } from "../service/inOrder";

// For staff, under /api/admin/meals
export const deskMealRoutes = Router();
deskMealRoutes.use(inOrder);
deskMealRoutes.get("/fetchDay", controller.fetchDay);
deskMealRoutes.get("/fetchNews", controller.fetchNews);
deskMealRoutes.post("/plates", controller.plates);
deskMealRoutes.post("/informed", controller.informed);
deskMealRoutes.post("/came", controller.came);
deskMealRoutes.post("/answer", controller.answerGuest);

// For guests, under /api/ordering/meal
export const guestMealRoutes = Router();
guestMealRoutes.get("/", controller.guestMeal);
guestMealRoutes.post("/came", controller.guestCame);
guestMealRoutes.post("/undo", controller.guestUndo);
guestMealRoutes.post("/ask", controller.guestAsk);
guestMealRoutes.post("/answer", controller.guestAnswer);
guestMealRoutes.post("/stop", controller.guestStop);

// For caretakers, under /api/meals
export const caretakerMealRoutes = Router();
caretakerMealRoutes.get("/today", controller.today);
caretakerMealRoutes.post("/came", controller.ticks);
