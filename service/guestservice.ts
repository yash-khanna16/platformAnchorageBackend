import {
  fetchAllGuests,
  fetchAdmin,
  addGuestData,
  fetchRoomResv,
  addBooking,
  fetchAvailRooms,
  fetchThisRooms,
  findGuest,
  fetchAllRooms,
  removeBooking,
  findConflict,
  editGuest,
  findInstantRoom,
  newRoom,
  fetchRoom,
  setIsActive,
  hideRoom,
  editEmailTemplate,
  getEmailTemplate,
  editGuestData,
  fetchUpcoming,
  fetchBookingByBookingId,
  fetchBookingsFrom,
  updateMealsModel,
  fetchMealsByDateModel,
  fetchMealsByBookingIdModel,
  fetchBookingLogsModel,
  addAuditLogsModal,
  fetchAdminByPassword,
  getAuditLogsServiceModel,
  fetchBookingDetails,
  fetchPassengerDetails,
  fetchExternalPassengerDetails,
  fetchMovementDetails,
  fetchAllFeedbackModel,
  fetchGuests,
  upsertGuest,
} from "../models/guestmodel";
import { deleteMovementByBookingIdService } from "./movementservice";
import bcrypt from "bcrypt";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";
import nodemailer from "nodemailer";
import { v4 as uuidv4 } from "uuid";
import { priorityQueue } from "./priorityqueue";
import { resolve } from "path";
import { error } from "console";

dotenv.config();

const transporter = nodemailer.createTransport({
  // service: "gmail", // You can use any email service
  host: "smtp.mailgun.org",
  port: 587,
  auth: {
    user: process.env.NODE_MAIL_USER,
    pass: process.env.NODEMAILER_PASSWORD,
  },
});

type BookingData = {
  checkin: Date;
  checkout: Date;
  email: string;
  meal_veg: number;
  meal_non_veg: number;
  remarks: string;
  additional: string;
  room: string;
  name: string;
  phone: number;
  company: string;
  vessel: string;
  rank: string;
  breakfast: number;
  booking_id: string;
};

export function getGuests(): Promise<any> {
  return new Promise((resolve, reject) => {
    fetchGuests()
      .then((results: any) => {
        resolve(results);
      })
      .catch((error: any) => {
        console.log(error);

        reject("internal server error");
      });
  });
}

export function searchGuests(): Promise<any> {
  return new Promise((resolve, reject) => {
    fetchAllGuests()
      .then((results: any) => {
        if (results.length === 0) {
          reject("No such guest present");
        } else {
          const sortedResults = results.sort((a: any, b: any) => new Date(a.checkin).getTime() - new Date(b.checkin).getTime());
          resolve(sortedResults);
        }
      })
      .catch((error: any) => {
        console.log(error);
        reject("Internal server error");
      });
  });
}


export function getAdmin(adminId: string, password: string): Promise<any> {
  return new Promise((resolve, reject) => {
    fetchAdmin(adminId)
      .then(async (results) => {
        try {
          if (results.rows.length === 0) {
            reject("Admin not found");
            return;
          }
          const compare = await bcrypt.compare(password, results.rows[0].password);

          if (compare) {
            const token = jwt.sign(
              {
                email: adminId,
                role: results.rows[0].role,
              },
              process.env.JWT_SECRET_KEY as string
            );

            resolve(token);
          } else {
            reject("Incorrect password");
          }
        } catch (error) {
          console.error("Error comparing passwords:", error);
          reject("Internal server error");
        }
      })
      .catch((error) => {
        console.error("Error fetching admin:", error);
        reject("Internal server error");
      });
  });
}

export function addGuests(guestData: {
  guestEmail: string;
  guestName: string;
  guestPhone: number;
  guestCompany: string;
  guestVessel: string;
  guestRank: string;
  guestId: string;
}): Promise<any> {
  return new Promise(async (resolve, reject) => {
    const isGuest = await findGuest(guestData.guestEmail);
    if (isGuest.rows.length === 0) {
      addGuestData(guestData)
        .then((results) => {
          resolve(results.rows);
        })
        .catch((error) => {
          console.log(error);
          reject("internal server error");
        });
    } else {
      try {
        const results = await editGuest(guestData);
        resolve(results.rows)
      }
      catch (error) {
        console.log("Error updating guest data:", error);
      }
    }
  });
}
export function getRoomResv(roomNo: string): Promise<any> {
  return new Promise((resolve, reject) => {
    fetchRoomResv(roomNo)
      .then((results) => {
        const sortedResults = results.sort((a, b) => new Date(a.checkin).getTime() - new Date(b.checkin).getTime());
        resolve(sortedResults);
      })
      .catch((error) => {
        console.log(error);
        reject("internal server error");
      });
  });
}

export function addBookingData(bookingData: {
  checkin: Date;
  checkout: Date;
  email: string;
  meal_veg: number;
  meal_non_veg: number;
  remarks: string;
  additional: string;
  room: string;
  name: string;
  phone: number;
  company: string;
  vessel: string;
  rank: string;
  breakfast: number;
  guestId: string;
}): Promise<any> {
  return new Promise(async (resolve, reject) => {
    bookingData.checkin = new Date(bookingData.checkin);
    bookingData.checkout = new Date(bookingData.checkout);
    if (bookingData.email.length === 0) {
      let auxEmail = uuidv4();
      auxEmail = `${auxEmail}@chotahaathi.com`;
      bookingData.email = auxEmail;
    }
    const checkData = {
      checkin: bookingData.checkin,
      checkout: bookingData.checkout,
      room: bookingData.room,
    };
    const booking_id = uuidv4();
    const conflicts: BookingData[] = await findConflictEntries(checkData);
    const newBookingData = { ...bookingData, booking_id: booking_id }
    conflicts.forEach((conflict) => {
      conflict.checkin = convertUTCToIST(conflict.checkin);
      conflict.checkout = convertUTCToIST(conflict.checkout);
    });

    newBookingData.checkin = convertUTCToIST(bookingData.checkin);
    newBookingData.checkout = convertUTCToIST(bookingData.checkout);


    const timeline = generateTimeline(newBookingData, conflicts);
    // console.log("timeline",timeline);
    let overBooking = 0;
    timeline.forEach((entry) => {
      console.log(entry);
      if (
        entry.occupancy !== '0-PLE OCCUPANCY' &&
        entry.occupancy !== 'SINGLE OCCUPANCY' &&
        entry.occupancy !== 'DOUBLE OCCUPANCY' &&
        entry.occupancy !== 'TRIPLE OCCUPANCY' &&
        entry.occupancy !== 'QUADRUPLE OCCUPANCY'
      ) {
        overBooking++;
      }
    });
    if (overBooking === 0) {
      // The guest's details are saved on the booking itself (see addBooking),
      // so reusing an email never changes another booking's name/vessel/etc.
      // The shared guests row for the email is only created or refreshed.
      try {
        await upsertGuest(bookingData);
      } catch (error) {
        console.log(error);
        reject("internal server error");
        return;
      }
      const bookingDataWithId = { ...bookingData, booking_id };

      addBooking(bookingDataWithId)
        .then((results) => {
          priorityQueue.enqueue(bookingDataWithId);

          resolve("Booking added suceessfull");
        })
        .catch((error) => {
          console.log(error);
          reject("internal server error");
        });
    } else {

      reject("room unavailable");
      return;
    }
  });
}

export function editBookingData(bookingData: {
  bookingId: string;
  checkin: Date;
  checkout: Date;
  email: string;
  meal_veg: number;
  meal_non_veg: number;
  remarks: string;
  additional: string;
  room: string;
  name: string;
  phone: number;
  company: string;
  vessel: string;
  rank: string;
  breakfast: number;
  originalEmail: string;
  guestId: string;
}) {
  return new Promise(async (resolve, reject) => {
    try {
      bookingData.checkin = new Date(bookingData.checkin);
      bookingData.checkout = new Date(bookingData.checkout);
      const guestData = await fetchBookingByBookingId(bookingData.bookingId);
      const editedBooking = { ...bookingData, booking_id: bookingData.bookingId };
      if (bookingData.room !== guestData.rows[0].room) {
        const currentTime = new Date();
        if (currentTime < bookingData.checkin) {
          await editGuestData(bookingData, bookingData.room);
          updateWelcomeEmail(editedBooking, guestData.rows[0].guest_email);
        }
        else {
          // The seconds in this check-out tell the bookings charts that the guest only changed rooms (see models/staysSql.ts).
          await editGuestData({ ...bookingData, checkout: currentTime }, guestData.rows[0].room);
          await addBooking({ booking_id: uuidv4(), checkin: currentTime, checkout: bookingData.checkout, email: bookingData.email, meal_veg: bookingData.meal_veg, meal_non_veg: bookingData.meal_non_veg, remarks: bookingData.remarks, additional: bookingData.additional, room: bookingData.room, breakfast: bookingData.breakfast, name: bookingData.name, phone: bookingData.phone, company: bookingData.company, vessel: bookingData.vessel, rank: bookingData.rank, guestId: bookingData.guestId })
        }
        resolve("Details Updated");
        return;
      }
      else {
        const conflicts: BookingData[] = await findConflictEntries({
          room: bookingData.room,
          checkin: bookingData.checkin,
          checkout: bookingData.checkout,
        });
        const newBookingData = { booking_id: bookingData.bookingId, checkin: bookingData.checkin, checkout: bookingData.checkout, email: bookingData.email, meal_veg: bookingData.meal_veg, meal_non_veg: bookingData.meal_non_veg, remarks: bookingData.remarks, additional: bookingData.additional, room: bookingData.room, breakfast: bookingData.breakfast, name: bookingData.name, company: bookingData.company, phone: bookingData.phone, vessel: bookingData.vessel, rank: bookingData.rank }
        conflicts.forEach((conflict) => {
          conflict.checkin = convertUTCToIST(conflict.checkin);
          conflict.checkout = convertUTCToIST(conflict.checkout);
        });
        newBookingData.checkin = convertUTCToIST(bookingData.checkin);
        newBookingData.checkout = convertUTCToIST(bookingData.checkout);
        const timeline = generateTimeline(newBookingData, conflicts);
        let overBooking = 0;
        timeline.forEach((entry) => {
          if (
            entry.occupancy !== '0-PLE OCCUPANCY' &&
            entry.occupancy !== 'SINGLE OCCUPANCY' &&
            entry.occupancy !== 'DOUBLE OCCUPANCY' &&
            entry.occupancy !== 'TRIPLE OCCUPANCY' &&
            entry.occupancy !== 'QUADRUPLE OCCUPANCY'
          ) {
            overBooking++;
          }
        });
        if (overBooking === 0) {
          await editGuestData(bookingData, bookingData.room);
          updateWelcomeEmail(editedBooking, guestData.rows[0].guest_email);
          resolve("Details Updated");
          return;
        }
        else {
          reject("room is booked for the given range can't change the checkout date");
          return;
        }
      }
    }
    catch (error) {
      reject("error editing guest data");
      return;
    }



    // console.log(overBooking);
    // if (overBooking === 0) {

    //   editBooking(bookingData)
    //     .then(async (results) => {
    //       try {
    //         if (bookingData.originalEmail === bookingData.email) {
    //           const guestData = {
    //             guestEmail: bookingData.email,
    //             guestName: bookingData.name,
    //             guestPhone: bookingData.phone,
    //             guestCompany: bookingData.company,
    //             guestVessel: bookingData.vessel,
    //             guestRank: bookingData.rank,
    //             guestId: bookingData.guestId,
    //           };
    //           await editGuest(guestData);
    //           const newOriginalCheckin = new Date(originalCheckin.rows[0].checkin);

    //           if (newOriginalCheckin.toISOString() !== bookingData.checkin.toISOString()) {
    //             const queueBooking = {
    //               checkin: bookingData.checkin,
    //               checkout: bookingData.checkout,
    //               email: bookingData.email,
    //               meal_veg: bookingData.meal_veg,
    //               meal_non_veg: bookingData.meal_non_veg,
    //               remarks: bookingData.remarks,
    //               additional: bookingData.additional,
    //               room: bookingData.room,
    //               name: bookingData.name,
    //               phone: bookingData.phone,
    //               company: bookingData.company,
    //               vessel: bookingData.vessel,
    //               rank: bookingData.rank,
    //               breakfast: bookingData.breakfast,
    //               booking_id: bookingData.bookingId,
    //             };
    //             priorityQueue.removeById(bookingData.bookingId);
    //             priorityQueue.enqueue(queueBooking);
    //             priorityQueue.getAllEntries();
    //           }
    //           resolve("successfully editted");
    //         } else {
    //           const isGuest = await findGuest(bookingData.email);
    //           if (isGuest.rows.length === 0) {
    //             try {
    //               const guestData = {
    //                 guestEmail: bookingData.email,
    //                 guestName: bookingData.name,
    //                 guestPhone: bookingData.phone,
    //                 guestCompany: bookingData.company,
    //                 guestVessel: bookingData.vessel,
    //                 guestRank: bookingData.rank,
    //                 guestOrgEmail: bookingData.originalEmail,
    //               };
    //               await updateGuestEmail(guestData);
    //               resolve("successfully editted");
    //             } catch (error) {
    //               console.log(error);
    //               reject("internal server error");
    //             }
    //           } else {
    //             const guestData = {
    //               guestEmail: bookingData.email,
    //               guestName: bookingData.name,
    //               guestPhone: bookingData.phone,
    //               guestCompany: bookingData.company,
    //               guestVessel: bookingData.vessel,
    //               guestRank: bookingData.rank,
    //               guestId: bookingData.guestId,
    //             };
    //             await editGuest(guestData);
    //             await deleteGuest(bookingData.originalEmail);
    //           }
    //           const queueBooking = {
    //             checkin: bookingData.checkin,
    //             checkout: bookingData.checkout,
    //             email: bookingData.email,
    //             meal_veg: bookingData.meal_veg,
    //             meal_non_veg: bookingData.meal_non_veg,
    //             remarks: bookingData.remarks,
    //             additional: bookingData.additional,
    //             room: bookingData.room,
    //             name: bookingData.name,
    //             phone: bookingData.phone,
    //             company: bookingData.company,
    //             vessel: bookingData.vessel,
    //             rank: bookingData.rank,
    //             breakfast: bookingData.breakfast,
    //             booking_id: bookingData.bookingId,
    //           };
    //           try {
    //             priorityQueue.removeById(bookingData.bookingId);
    //             priorityQueue.enqueue(queueBooking);
    //             resolve("Edit booking successfull");
    //           } catch {
    //             priorityQueue.enqueue(queueBooking);
    //             resolve("Edit booking successfull");
    //           }
    //           resolve("editted successfully");
    //         }
    //       } catch {
    //         reject("Error changing the guest details");
    //       }
    //     })
    //     .catch((error) => {
    //       console.log(error);
    //       reject("internal server error");
    //     });
    // } else {
    //   reject("room is booked for the given range cant change the checkout date");
    //   return;
    // }
    // }

  });
}

export async function fetchAvailableRooms(checkData: {
  checkin: Date;
  checkout: Date;
}): Promise<any> {

  checkData.checkin = new Date(checkData.checkin);
  checkData.checkout = new Date(checkData.checkout);

  try {
    const allRooms = await fetchAllRooms();

    const result = await fetchAvailRooms(checkData);

    const conditionMap = new Map(
      result.rows.map((room: { room: string; condition_met: string }) => [
        room.room,
        room.condition_met,
      ])
    );
    const availableRooms = allRooms.filter(
      (room: { room: string }) => conditionMap.get(room.room) !== "false"
    );

    return availableRooms;
  } catch (error) {
    console.error(error);
    throw new Error("internal server error");
  }
}
export async function fetchMigrationRooms(
  formData: {
    checkin: Date;
    checkout: Date;
    email: string;
    meal_veg: number;
    meal_non_veg: number;
    remarks: string;
    additional: string;
    room: string;
    name: string;
    phone: number;
    company: string;
    vessel: string;
    rank: string;
    breakfast: number;
    booking_id: string;
  }
): Promise<any> {
  try {
    formData.checkin = new Date(formData.checkin);
    formData.checkout = new Date(formData.checkout);
    const currentTime = new Date();
    const allRooms: { room: string; active: boolean }[] = await fetchAllRooms();

    // Use Promise.all directly without separate promise creation
    const roomConflictArray = (
      await Promise.all(
        allRooms.map(async (currentRoom) => {
          const conflicts = await findConflictEntries({
            checkin: formData.checkin,
            checkout: formData.checkout,
            room: currentRoom.room,
          });

          // Calculate occupancy for the room
          const occupancy = conflicts.reduce((count:any, conflict:any) => {
            if (conflict.checkin < currentTime && conflict.checkout > currentTime) {
              return count + 1;
            }
            return count;
          }, 0);

          const status = `${occupancy}/4`;

          // Exclude fully occupied rooms
          if (status === "4/4") {
            return null;
          }

          return {
            room: currentRoom.room,
            max_people: status,
            conflicts,
          };
        })
      )
    ).filter((conflict) => conflict !== null);

    return roomConflictArray;
  } catch (error) {
    console.error(error);
    throw new Error("internal server error");
  }
}


export async function getThisRoom(checkData: {
  checkin: Date;
  checkout: Date;
  room: string;
}): Promise<any> {
  try {
    const result = await fetchThisRooms(checkData);
    return result;
  } catch (error) {
    console.error(error);
    throw new Error("internal server error");
  }
}

// Guests get one welcome email, this long before they check in.
const WELCOME_EMAIL_LEAD = 2 * 60 * 60 * 1000;

monitorQueue();

// Keeps the waiting email in step with an edited booking. Once it has gone out, an edit
// must not send it again, unless the email address itself was filled in or corrected.
function updateWelcomeEmail(booking: BookingData, previousEmail: string | null) {
  const wasWaiting = priorityQueue.removeById(booking.booking_id) !== undefined;
  const notDueYet = booking.checkin.getTime() > Date.now() + WELCOME_EMAIL_LEAD;
  const newAddress = booking.email.trim().toLowerCase() !== (previousEmail ?? "").trim().toLowerCase();
  if (wasWaiting || notDueYet || newAddress) {
    priorityQueue.enqueue(booking);
  }
}

// The waiting emails are only kept in memory, so they are read from the bookings again
// when the server starts.
export async function restoreWelcomeEmails() {
  const bookings: BookingData[] = await fetchBookingsFrom(new Date(Date.now() + WELCOME_EMAIL_LEAD));
  const waiting = new Set(priorityQueue.getAllEntries().map((booking) => booking.booking_id));
  bookings
    .filter((booking) => !waiting.has(booking.booking_id))
    .forEach((booking) => priorityQueue.enqueue(booking));
  console.log(`${bookings.length} welcome emails are waiting`);
}

export async function triggerBooking(booking: BookingData) {
  if (!booking.email.includes("@chotahaathi.com")) {
    const result = await fetchEmailTemplate("welcome");
    let content: string = result.content;
    content = content.replace("Guest", booking.name);
    content = content.replace("bookingid", booking.booking_id);
    const subject = result.subject;
    const mailOptions = {
      from: process.env.NODE_MAIL_FROM_EMAIL,
      to: booking.email,
      subject: subject,
      text: content,
    };
    console.log(
      `Sending Email to ${booking.email} from: ${process.env.NODE_MAIL_FROM_EMAIL} user: ${process.env.NODE_MAIL_USER} `
    );
    transporter.sendMail(mailOptions, (error, info) => {
      if (error) {
        console.log("Error sending email:", error);
      } else {
        console.log("Email sent to: ", booking.email, " response: ", info.response);
      }
    });
  } else {

  }
}

function monitorQueue() {
  setInterval(() => {
    if (!priorityQueue.isEmpty()) {
      const topBooking = priorityQueue.peek();
      if (topBooking) {
        if (Date.now() + WELCOME_EMAIL_LEAD >= topBooking.checkin.getTime()) {
          priorityQueue.dequeue();
          // Nobody is welcomed to a stay that is already over, such as one entered afterwards.
          if (topBooking.checkout.getTime() > Date.now()) {
            triggerBooking(topBooking);
          }
        }
      }
    }
  }, 10000);
}

export function deleteThisBooking(bookingId: string): Promise<any> {
  return new Promise((resolve, reject) => {
    removeBooking(bookingId)
      .then(async (results) => {
        try {
          priorityQueue.removeById(bookingId);
          const data = await deleteMovementByBookingIdService(bookingId);
          resolve(data);
        } catch {

          reject("Some problem occured");
        }
      })
      .catch((error) => {
        console.log(error);
        reject("internal server error");
      });
  });
}

export function findConflictEntries(bookingData: {
  checkin: Date;
  checkout: Date;
  room: string;
}): Promise<any> {
  return new Promise((resolve, reject) => {
    bookingData.checkin = new Date(bookingData.checkin);
    bookingData.checkout = new Date(bookingData.checkout);
    findConflict(bookingData)
      .then((results) => {
        resolve(results.rows);
      })
      .catch((error) => {
        console.log(error);
        reject("internal server error");
      });
  });
}

export function getInstantRoom(): Promise<any> {
  return new Promise(async (resolve, reject) => {
    try {
      const newDate = new Date();

      const result = await findInstantRoom(newDate);

      // Wait for all fetchUpcoming promises to resolve
      const updatedRows = await Promise.all(
        result.rows.map(async (row) => {
          row.status = row.status + "/4";
          const res = await fetchUpcoming(row.room);
          row.upcoming = res;
          return row;
        })
      );

      resolve(updatedRows);
    } catch (error) {
      reject("Internal Server Error");
    }
  });
}

export function addNewRoom(room: string): Promise<any> {
  return new Promise(async (resolve, reject) => {
    const isRoom = await fetchRoom(room);
    if (isRoom.rows.length === 1) {
      try {
        setIsActive(room);
        resolve("Room added successfully");
      } catch {
        reject("server issue");
      }
    } else {
      newRoom(room)
        .then((results) => {
          resolve("Room added successfully");
        })
        .catch((error) => {
          console.log(error);
          reject("internal server error");
        });
    }
  });
}

export function removeRoom(room: string): Promise<any> {
  return new Promise(async (resolve, reject) => {
    const isRoomvalid = await fetchRoomResv(room);
    if (isRoomvalid.length >= 1) {
      reject("no change");
    } else {
      hideRoom(room)
        .then((results) => {
          resolve("Room deleted successfully");
        })
        .catch((error) => {
          console.log(error);
          reject("internal server error");
        });
    }
  });
}

export function updateEmailTemplate(
  template: string,
  content: string,
  subject: string
): Promise<any> {
  return new Promise(async (resolve, reject) => {
    editEmailTemplate(template, content, subject)
      .then((results) => {
        resolve({ message: "Template Edited Successfully" });
      })
      .catch((error) => {
        console.log(error);
        reject({ message: "internal server error" });
      });
  });
}

export function fetchEmailTemplate(template_name: string): Promise<any> {
  return new Promise(async (resolve, reject) => {
    getEmailTemplate(template_name)
      .then((results) => {
        resolve(results.rows[0]);
      })
      .catch((error) => {
        console.log(error);
        reject("internal server error");
      });
  });
}
export function updateMealsService(mealDetails: MealDetails[]): Promise<any> {
  return new Promise(async (resolve, reject) => {
    mealDetails.map((meal) => {

      meal.date = new Date(meal.date);
    });
    updateMealsModel(mealDetails)
      .then((results) => {
        resolve(results);
      })
      .catch((error) => {
        console.log(error);
        reject("internal server error");
      });
  });
}

export function fetchMealsByDateService(date: string): Promise<any> {
  return new Promise(async (resolve, reject) => {
    const newDate = new Date(new Date(date).getTime() + 5.5 * 60 * 60 * 1000)
      .toISOString()
      .split("T")[0];

    fetchMealsByDateModel(newDate)
      .then((results) => {
        results.rows.map((row: any) => {
          row.date = newDate;
        });
        resolve(results.rows);
      })
      .catch((error) => {
        console.log(error);
        reject("internal server error");
      });
  });
}
export function fetchMealsByBookingIdService(bookingId: string): Promise<any> {
  return new Promise(async (resolve, reject) => {
    fetchMealsByBookingIdModel(bookingId)
      .then((results) => {
        results.rows.map((row: any) => {
          row.date = new Date(new Date(row.date).getTime() + 5.5 * 60 * 60 * 1000);
        });
        resolve(results.rows);
      })
      .catch((error) => {
        console.log(error);
        reject("internal server error");
      });
  });
}

export function convertUTCToIST(date: Date): Date {
  // Calculate the IST offset in milliseconds (5 hours 30 minutes)
  const istOffset: number = 5 * 60 * 60 * 1000 + 30 * 60 * 1000;

  // Get the UTC time in milliseconds
  const utcTime: number = date.getTime();

  // Calculate the IST time by adding the offset
  const istTime: Date = new Date(utcTime + istOffset);

  return istTime;
}

type TimelineEntry = {
  start: Date;
  end: Date;
  occupancy: string;
  bookings: BookingData[];
};

type BookingDateRange = {
  start: string;
  end: string;
  bookings: BookingData[];
};

type BookingCategoryByDateRange = {
  singleBookingRanges: BookingDateRange[];
  doubleBookingRanges: BookingDateRange[];
  tripleBookingRanges: BookingDateRange[];
  quadrupleBookingRanges: BookingDateRange[];
};

export async function fetchOccupancyByBookingService(bookingId: string): Promise<any> {
  return new Promise(async (resolve, reject) => {
    try {
      const data = await fetchBookingByBookingId(bookingId);
      const bookingData: BookingData = data.rows[0];
      const conflicts: BookingData[] = await findConflictEntries({
        checkin: bookingData.checkin,
        checkout: bookingData.checkout,
        room: bookingData.room,
      });



      conflicts.forEach((conflict) => {
        conflict.checkin = convertUTCToIST(conflict.checkin);
        conflict.checkout = convertUTCToIST(conflict.checkout);
      });

      bookingData.checkin = convertUTCToIST(bookingData.checkin);
      bookingData.checkout = convertUTCToIST(bookingData.checkout);



      const timeline = generateTimeline(bookingData, conflicts);
      resolve(timeline);
    } catch (error) {
      console.log("first ", error);
      reject(error);
    }
  });
}

function generateTimeline(bookingData: BookingData, conflicts: BookingData[]): TimelineEntry[] {
  interface Event {
    time: Date;
    type: "start" | "end";
    booking: BookingData;
  }

  const events: Event[] = [];

  // Add the main booking as an event
  events.push({ time: bookingData.checkin, type: "start", booking: bookingData });
  events.push({ time: bookingData.checkout, type: "end", booking: bookingData });

  // Add conflict bookings as events
  conflicts.forEach((conflict) => {
    events.push({ time: conflict.checkin, type: "start", booking: conflict });
    events.push({ time: conflict.checkout, type: "end", booking: conflict });
  });

  // Sort events by time
  events.sort((a, b) => a.time.getTime() - b.time.getTime());

  const timeline: TimelineEntry[] = [];
  const activeBookings: Map<string, BookingData> = new Map();
  let lastTime: Date = events[0].time;

  events.forEach((event) => {
    if (event.time.getTime() !== lastTime.getTime()) {
      timeline.push({
        start: lastTime,
        end: event.time,
        occupancy: getOccupancyDescription(activeBookings.size),
        bookings: Array.from(activeBookings.values()),
      });
      lastTime = event.time;
    }

    if (event.type === "start") {
      activeBookings.set(event.booking.booking_id, event.booking);
    } else if (event.type === "end") {
      activeBookings.delete(event.booking.booking_id);
    }
  });

  // Add final timeline entry if there's remaining active bookings
  if (activeBookings.size > 0) {
    timeline.push({
      start: lastTime,
      end: events[events.length - 1].time,
      occupancy: getOccupancyDescription(activeBookings.size),
      bookings: Array.from(activeBookings.values()),
    });
  }

  let filteredTimeLine: TimelineEntry[] = [];

  timeline.forEach((event) => {
    if (
      event.start.getTime() >= bookingData.checkin.getTime() &&
      event.end.getTime() <= bookingData.checkout.getTime()
    ) {
      filteredTimeLine.push(event);
    }
  });

  return filteredTimeLine;
}

function getOccupancyDescription(size: number): string {
  switch (size) {
    case 1:
      return "SINGLE OCCUPANCY";
    case 2:
      return "DOUBLE OCCUPANCY";
    case 3:
      return "TRIPLE OCCUPANCY";
    case 4:
      return "QUADRUPLE OCCUPANCY";
    default:
      return `${size}-PLE OCCUPANCY`;
  }
}

export function fetchBookingLogsService(): Promise<any> {
  return new Promise(async (resolve, reject) => {
    fetchBookingLogsModel()
      .then((results) => {
        const sortedResults = results.rows.sort((a: any, b: any) => new Date(b.checkin).getTime() - new Date(a.checkin).getTime());
        resolve(sortedResults);
      })
      .catch((error) => {
        console.log(error);
        reject("internal server error");
      });
  });
}

export function addAuditLogs(auditData: { user: string; endpoint: string }): Promise<any> {
  return new Promise(async (resolve, reject) => {
    const time = new Date();

    const auditId = uuidv4();
    const newAuditData = {
      ...auditData,
      auditId: auditId,
      time: time,
      name: "",
      phone: "",
    };
    try {
      const results = await addAuditLogsModal(newAuditData);
      resolve(results);
    } catch (error) {
      console.log(error);
      reject("internal server error");
    }
  });
}
export async function getAuditLogs(auditData: { password: string; id: string; endpoint: string }): Promise<any> {
  try {

    const time = new Date();
    const adminData = await fetchAdminByPassword(auditData.password);
    if (adminData.length === 0) {
      throw new Error("Invalid password");
    }
    const auditId = uuidv4();
    const user = adminData[0].email;
    let newAuditData: any = { ...auditData, user, auditId, time, name: "", phone: "" };

    if (auditData.endpoint === "api/admin/deleteBooking") {
      const bookingData = await fetchBookingDetails(auditData.id);
      newAuditData.name = bookingData[0].name;
      newAuditData.phone = bookingData[0].phone;
    } else if (auditData.endpoint === "/api/movement/deletePassengerFromMovement") {
      const passengerData = await fetchPassengerDetails(auditData.id);
      if (passengerData[0].booking_id === null) {
        const externalPassengerData = await fetchExternalPassengerDetails(auditData.id);
        newAuditData.name = externalPassengerData[0].name;
        newAuditData.phone = externalPassengerData[0].phone;
      } else {
        const bookingData = await fetchBookingDetails(passengerData[0].booking_id);
        newAuditData.name = bookingData[0].name;
        newAuditData.phone = bookingData[0].phone;
      }
    } else if (auditData.endpoint === "/api/movement/deleteMovementFromMovementId") {
      const movementData = await fetchMovementDetails(auditData.id);
      newAuditData.name = movementData.map((row: any) => row.passenger_name).join(", ");
      newAuditData.phone = movementData.map((row: any) => row.phone).join(", ");
    }


    const results = await addAuditLogsModal(newAuditData);
    return results;
  } catch (error) {
    console.error(error);
    throw new Error("Internal server error");
  }
}
export function getAuditLogsService(): Promise<any> {
  return new Promise(async (resolve, reject) => {
    getAuditLogsServiceModel()
      .then((results) => {
        const sortedResults = results.rows.sort((a: any, b: any) => new Date(b.time).getTime() - new Date(a.time).getTime());
        resolve(sortedResults);
      })
      .catch((error) => {
        console.log(error);
        reject("internal server error");
      });
  });
}
export function fetchAllFeedbackService(): Promise<any> {
  return new Promise(async (resolve, reject) => {
    fetchAllFeedbackModel()
      .then((results) => {
        resolve(results);
      })
      .catch((error) => {
        console.log(error);
        reject("internal server error");
      });
  });
}
export function fetchAllRoomsService(): Promise<any> {
  return new Promise(async (resolve, reject) => {
    fetchAllRooms()
      .then((results) => {
        resolve(results);
      })
      .catch((error) => {
        console.log(error);
        reject("internal server error");
      });
  });
}
