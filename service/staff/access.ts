// Who may do what in the staff app.
//
// Somebody has some of the ticks below, or is an owner with full access. One owner is the main one:
// only they can change or remove the other owners, and nobody can change or remove them.
//
// Every address of the server that belongs to the staff app stands in one of the lists here, with
// the ticks that open it. An address in no list is only for full access, so a new one stays closed
// until somebody adds it.
import { NextFunction, Request, Response, Router } from "express";
import { addAuditLogs } from "../guestservice";

export const PAGES = ["bookings", "meals", "transport", "orders", "menu", "reports"] as const;
export const TICKS = [...PAGES, "delete"] as const;
export type Tick = (typeof TICKS)[number];

export const isFull = (staff: { access: string[] }) => staff.access.includes("full");
export const isMain = (staff: { access: string[] }) => staff.access.includes("main");
export const may = (staff: { access: string[] }, tick: Tick) => isFull(staff) || staff.access.includes(tick);

// One of the ticks in `open` is enough. `also` is needed on top.
type Rule = { open: Tick[]; also?: Tick; logged: boolean };
const quiet = (...open: Tick[]): Rule => ({ open, logged: false });
const logged = (...open: Tick[]): Rule => ({ open, logged: true }); // the audit log keeps who did it
const deleting = (page: Tick): Rule => ({ open: [page], also: "delete", logged: false }); // writes its own line in the audit log, see askOwnPassword

export const guestRules: Record<string, Rule> = {
  "/searchAllGuest": quiet("bookings", "transport", "menu"), // without bookings: fewer details, see guestDetailsFor
  "/getReserv": quiet("bookings"),
  "/addGuests": logged("bookings"),
  "/addBooking": logged("bookings"),
  "/editBooking": logged("bookings"),
  "/deleteBooking": deleting("bookings"),
  "/getAvailableRooms": quiet("bookings"),
  "/instantAvailableRooms": quiet("bookings"),
  "/getMigrationRooms": logged("bookings"),
  "/addRoom": logged("bookings"),
  "/deleteRoom": logged("bookings"),
  "/fetchMealsByBookingId": quiet("bookings"),
  "/fetchOccupancyByBooking": quiet("bookings"),
  "/fetchBookingLogs": quiet("bookings"),
  "/getSignedDocumentUrl": logged("bookings"),
  "/fetchMealsByDate": quiet("meals"),
  "/updateMeals": logged("meals"),
  "/getAllRooms": logged("orders"),
  "/fetchAllFeedback": logged("reports"),
  "/countLowRatings": quiet("reports"),
  "/followUpLowRating": logged("reports"),
  "/fetchAuditLog": quiet("reports"),
  "/getEmailTemplate": quiet("menu"),
  "/editEmailTempalate": logged("menu"),
};

export const mealRules: Record<string, Rule> = {
  "/fetchDay": quiet("meals"),
  "/fetchNews": quiet("meals"),
  "/plates": logged("meals"),
  "/informed": logged("meals"),
  "/came": logged("meals"),
  "/answer": logged("meals"),
};

export const orderRules: Record<string, Rule> = {
  "/fetchAllOrders": quiet("orders"),
  "/updateOrderStatus": logged("orders"),
  "/updateDelay": logged("orders"),
  "/deleteOrder": logged("orders"),
  "/getBookingDetailsForRoom": quiet("orders"),
  "/addOrder": logged("orders"),
  "/fetchOrderingSettings": quiet("orders"),
  "/saveOrderingSettings": logged("orders"),
  "/fetchAllItems": quiet("orders", "menu"),
  "/putItem": logged("menu"),
  "/updateItem": logged("menu"),
  "/deleteItem": logged("menu"),
  "/updateCategory": logged("menu"),
  "/saveDayAndNight": logged("menu"),
  "/fetchAllCouponsAdmin": quiet("menu"),
  "/addCoupon": logged("menu"),
  "/updateCoupon": logged("menu"),
  "/deleteCoupon": logged("menu"),
};

export const tripRules: Record<string, Rule> = {
  "/fetchMovement": quiet("transport"),
  "/addMovement": logged("transport"),
  "/editMovement": logged("transport"),
  "/fetchAvailableCars": quiet("transport"),
  "/fetchAvailableDrivers": quiet("transport"),
  "/fetchAllCars": quiet("transport"),
  "/fetchAllDrivers": quiet("transport"),
  "/addCar": logged("transport"),
  "/deleteCar": logged("transport"),
  "/addDriver": logged("transport"),
  "/deleteDriver": logged("transport"),
  "/deletePassengerFromMovement": deleting("transport"),
  "/deleteMovementFromMovementId": deleting("transport"),
  "/fetchMovementByBookingId": quiet("bookings"),
  "/fetchEachPassenger": quiet("bookings"),
};

export const websiteRules: Record<string, Rule> = {
  "/fetchWebsiteBookings": quiet("bookings"),
  "/fetchWebsiteSettings": quiet("bookings"),
  "/saveWebsiteSettings": logged("bookings"),
  "/switchWebsite": logged("bookings"),
  "/fetchCompanies": quiet("bookings"),
  "/saveCompany": logged("bookings"),
  "/removeCompany": logged("bookings"),
  "/cancelWebsiteBooking": deleting("bookings"),
};

export const reportRules: Record<string, Rule> = { "*": logged("reports") };

// Manage Staff. Its changes write their own lines, with the name of the person.
export const staffRules: Record<string, Rule> = {
  "/people": quiet(),
  "/add": quiet(),
  "/change": quiet(),
  "/newlink": quiet(),
  "/remove": quiet(),
  "/caretakers": quiet(),
  "/caretakers/add": quiet(),
  "/caretakers/change": quiet(),
  "/caretakers/newlink": quiet(),
  "/caretakers/remove": quiet(),
};

// The staff app goes by the header. The status alone says too little: 401 also stands for
// "this email is already present" on some addresses.
const REFUSALS = {
  "signed-out": { status: 401, message: "Please sign in again." },
  closed: { status: 403, message: "You don't have access to this." },
};
export function refuse(res: Response, why: keyof typeof REFUSALS) {
  const { status, message } = REFUSALS[why];
  res.status(status).set("staff-access", why).send({ message });
}

// Goes in front of the routes that a list describes, after signedIn. Express compares the
// address here just as it does for the route itself, so no way of writing it gets around this.
export function gate(rules: Record<string, Rule>) {
  const check = ({ open, also, logged }: Rule) => async (req: Request, res: Response, next: NextFunction) => {
    const { staff } = res.locals;
    const isOpen = open.some((tick) => may(staff, tick)) && (!also || may(staff, also));
    if (!isOpen && !isFull(staff)) return refuse(res, "closed");
    try {
      if (logged) await addAuditLogs({ user: staff.email, endpoint: req.originalUrl });
    } catch {
      return res.status(500).send({ message: "Something went wrong, Please try again!" });
    }
    next("router");
  };
  const router = Router();
  for (const [path, rule] of Object.entries(rules)) router.all(path, check(rule));
  router.use(check(logged()));
  return router;
}

// The trip pages and the coupon form choose from the list of guests, and get only what they show.
const FOR_TRIPS = ["booking_id", "name", "room", "checkin", "checkout", "phone", "company", "rank"];
const FOR_COUPONS = ["booking_id", "name", "room", "checkin", "checkout", "guest_email"];
export function guestDetailsFor(staff: { access: string[] }, rows: any[]) {
  if (may(staff, "bookings")) return rows;
  const fields = [...(may(staff, "transport") ? FOR_TRIPS : []), ...(may(staff, "menu") ? FOR_COUPONS : [])];
  return rows.map((row) => Object.fromEntries(fields.map((field) => [field, row[field]])));
}
