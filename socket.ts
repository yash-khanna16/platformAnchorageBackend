// Live updates for staff screens.
//
// This is only a doorbell. It says "the orders changed" and carries no guest details.
// A screen that hears it asks for the orders again with its own staff login, so there is
// one place that decides who may see what.
import { Server as HttpServer } from "http";
import { Server as SocketIOServer } from "socket.io";
import { staffFromToken } from "./middlewares/stafftoken";

let io: SocketIOServer | undefined;

export function initializeSocket(server: HttpServer) {
  io = new SocketIOServer(server, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"],
    },
  });

  // Only signed-in staff can connect.
  io.use((socket, next) => {
    if (staffFromToken(socket.handshake.auth?.token)) next();
    else next(new Error("Please sign in"));
  });

  // Tells the screen that it will hear about every change from now on. Until a screen
  // hears this, it has to keep checking by itself.
  io.on("connection", (socket) => {
    socket.emit("staff_ready");
  });
}

// Never throws. An order must go through even when no screen can be told about it.
export function tellStaffOrdersChanged() {
  try {
    io?.emit("orders_changed");
  } catch (error) {
    console.error("Could not tell the staff screens about an order: ", error);
  }
}
