// Live updates for staff screens.
//
// This is only a doorbell. It says "the orders changed" or "the meals changed" and carries no
// guest details. A screen that hears it asks again with its own staff login, so there is
// one place that decides who may see what.
import { Server as HttpServer } from "http";
import { Server as SocketIOServer } from "socket.io";
import { may } from "./service/staff/access";
import { whoIs } from "./service/staff/login";

let io: SocketIOServer | undefined;

export function initializeSocket(server: HttpServer) {
  io = new SocketIOServer(server, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"],
    },
    // A screen whose line got stuck notices within 20 seconds, calls again and asks what it missed.
    pingInterval: 10 * 1000,
    pingTimeout: 10 * 1000,
  });

  // Only for people who are signed in and may see the orders.
  io.use(async (socket, next) => {
    try {
      const staff = await whoIs(socket.handshake.auth?.token);
      if (!staff) return next(new Error("Please sign in"));
      if (!may(staff, "orders")) return next(new Error("No access to the orders"));
      socket.data.email = staff.email;
      next();
    } catch (error) {
      console.error("Could not look up a staff login:", error);
      next(new Error("The server is busy"));
    }
  });

  // Tells the screen that it will hear about every change from now on. Until a screen
  // hears this, it has to keep checking by itself.
  io.on("connection", (socket) => {
    socket.join(roomOf(socket.data.email));
    socket.emit("staff_ready");
  });
}

const roomOf = (email: string) => `staff ${email}`;

// When somebody's access changes. Their screens call again, and get what they may have now.
export function hangUp(email: string) {
  io?.in(roomOf(email)).disconnectSockets(true);
}

// Never throws. An order must go through even when no screen can be told about it.
function ring(what: "orders_changed" | "meals_changed") {
  try {
    io?.emit(what);
  } catch (error) {
    console.error(`Could not tell the staff screens: ${what}`, error);
  }
}
export const tellStaffOrdersChanged = () => ring("orders_changed");
export const tellStaffMealsChanged = () => ring("meals_changed");
