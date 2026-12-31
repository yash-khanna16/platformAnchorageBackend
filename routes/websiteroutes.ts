import { Router } from "express";
import * as controller from "../controllers/websitecontroller";
import { inOrder } from "../service/inOrder";
import { askOwnPassword } from "../service/staff/login";

// For everybody, under /api/site.
export const siteRoutes = Router();
siteRoutes.get("/start", controller.siteStart);
siteRoutes.get("/rooms", controller.siteRooms);
siteRoutes.post("/book", controller.siteBook);
siteRoutes.post("/booking", controller.siteBooking);
siteRoutes.post("/find", controller.siteFind);
siteRoutes.post("/cancel", controller.siteCancel);
siteRoutes.post("/request", controller.siteRequest);

// For the desk, under /api/admin/website.
export const websiteAdminRoutes = Router();
websiteAdminRoutes.use(inOrder);
websiteAdminRoutes.get("/fetchWebsiteBookings", controller.fetchWebsiteBookings);
websiteAdminRoutes.get("/fetchWebsiteSettings", controller.fetchWebsiteSettings);
websiteAdminRoutes.post("/saveWebsiteSettings", controller.saveWebsiteSettings);
websiteAdminRoutes.post("/switchWebsite", controller.switchWebsite);
websiteAdminRoutes.get("/fetchCompanies", controller.fetchCompanies);
websiteAdminRoutes.post("/saveCompany", controller.changeCompany);
websiteAdminRoutes.post("/removeCompany", controller.dropCompany);
websiteAdminRoutes.get("/fetchCustomers", controller.fetchCustomers);
websiteAdminRoutes.post("/addCustomer", controller.newCustomer);
websiteAdminRoutes.post("/moveCustomer", controller.nextCustomer);
websiteAdminRoutes.post("/stopCustomer", controller.dropCustomer);
websiteAdminRoutes.post("/cancelWebsiteBooking", askOwnPassword("/api/admin/website/cancelWebsiteBooking", "bookingcode"), controller.cancelWebsiteBooking);
