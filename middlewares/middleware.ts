import { configDotenv } from "dotenv";
import { NextFunction, Request, Response } from "express";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";
import { decode } from "punycode";
import { addAuditLogs, getAuditLogs, WrongPassword } from "../service/guestservice";

dotenv.config();

export async function verifyAdmin(req: Request, res: Response, next: NextFunction) {
  const token = req.headers.token as string;
  if (!token) {
    console.log("no token");
    return res.status(401).send({ message: "Access Denied" });
  }
  try {
    const decoded: any = jwt.verify(token, process.env.JWT_SECRET_KEY as string);
    // Staff tokens always carry a role. Guest tokens do not, and must never pass.
    if (!decoded.role) {
      return res.status(403).send({ message: "Access Denied" });
    }
    const skipAuditLog = [
      "/searchAllGuest",
      "/getReserv",
      "/getAvailableRooms",
      "/instantAvailableRooms",
      "/getEmailTemplate",
      "/fetchMealsByDate",
      "/fetchMealsByBookingId",
      "/fetchOccupancyByBooking",
      "/fetchBookingLogs",
      "/fetchAuditLog",
      "/fetchMovement",
      "/fetchAvailableCars",
      "/fetchAvailableDrivers",
      "/fetchAllCars",
      "/fetchAllDrivers",
      "/fetchEachPassenger",
      "/fetchMovementByBookingId",
      "/fetchEachPassenger",
      "/getSignedDocumentUrl",
      "/fetchAllItems",
      "/fetchAllOrders",
      "/fetchAllCouponsAdmin",
      "/getBookingDetailsForRoom",
      "/fetchOrderingSettings",
      "/countLowRatings", // every open staff page asks once a minute
    ];
    // These write their own line, see askDeletePassword.
    const logsItself = ["/deleteBooking", "/deletePassengerFromMovement", "/deleteMovementFromMovementId"];

    if (!skipAuditLog.includes(req.url) && !logsItself.includes(req.url)) {
      await addAuditLogs({
        user: decoded.email,
        endpoint: req.originalUrl,
      });
    }
    next();
  } catch (error) {
    console.error("Invalid Token:", error);
    res.status(400).send({ message: "Invalid Token" });
  }
}

// Belongs to a route that deletes, after verifyAdmin. Asks for the delete password and logs who it
// belongs to. `idHeader` names what is being deleted.
export function askDeletePassword(endpoint: string, idHeader: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await getAuditLogs({
        password: req.headers.password as string,
        id: req.headers[idHeader] as string,
        endpoint,
      });
    } catch (error) {
      if (error instanceof WrongPassword) {
        return res.status(400).send({ message: "Wrong password" });
      }
      return res.status(500).send({ message: "Something went wrong, Please try again!" });
    }
    next();
  };
}

// Use after verifyAdmin.
export function requireSuperadmin(req: Request, res: Response, next: NextFunction) {
  const decoded: any = jwt.decode(req.headers.token as string);
  if (decoded?.role !== "superadmin") {
    return res.status(403).send({ message: "Access Denied" });
  }
  next();
}
