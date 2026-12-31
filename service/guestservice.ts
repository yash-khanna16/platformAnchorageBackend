import {
  fetchAllGuests,
  addGuestData,
  fetchRoomResv,
  addBooking,
  fetchAvailRooms,
  fetchThisRooms,
  findGuestAnyCase,
  fetchAllRooms,
  removeBooking,
  findConflict,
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
  getAuditLogsServiceModel,
  fetchBookingDetails,
  fetchPassengerDetails,
  fetchExternalPassengerDetails,
  fetchMovementDetails,
  fetchAllFeedbackModel,
  fetchGuests,
  upsertGuest,
  lockRoom,
  lockBooking,
  leavePastMeals,
  moveOpenOrders,
} from "../models/guestmodel";
import { readFollowUps } from "./ordering/lowratings";
import { deleteMovementByBookingIdService } from "./movementservice";
import dotenv from "dotenv";
import nodemailer from "nodemailer";
import { v4 as uuidv4 } from "uuid";
import pool, { withTransaction } from "../db";
import { upsertGuestForCheckInQuery } from "../models/cosqueries";
import { tellStaffMealsChanged, tellStaffOrdersChanged } from "../socket";
import { bookingChanged } from "./meals/bookings";
import { isOnTheWay, noteBooking } from "./messages/arrivals";
import { emailIsKnown } from "./messages/send";
import { priorityQueue } from "./priorityqueue";
import { fillWelcomeText, isRealEmail, sender } from "./ordering/mail";
import { wholeMinute } from "./website/days";
import { followOnWebsite, guestOfCode, lockWebsiteBooking, websiteClash, websiteCodeOf } from "./website/portal";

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
    try {
      const isGuest = await findGuestAnyCase(guestData.guestEmail);
      if (isGuest.rows.length > 0) {
        reject("Email already present");
        return;
      }
      const results = await addGuestData(guestData);
      resolve(results.rows);
    } catch (error) {
      console.log(error);
      reject("internal server error");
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
    try {
      bookingData.checkin = new Date(bookingData.checkin);
      bookingData.checkout = new Date(bookingData.checkout);
      if (!bookingData.room?.trim()) throw new BookingRefused("Please choose a room.");
      if (bookingData.email.length === 0) {
        bookingData.email = `${uuidv4()}@chotahaathi.com`;
      }
      const booking = { ...bookingData, booking_id: uuidv4() };

      await withTransaction(async (client) => {
        await lockRoom(booking.room, client);
        const others = (await findConflict(booking, client)).rows;
        if (others.some((other: any) => isSameBooking(booking, other))) {
          throw new BookingRefused("This guest is already booked in this room for the same time. For another guest, change the name.");
        }
        const clash = websiteClash(booking.room, booking, others);
        if (clash) throw new BookingRefused(clash);
        if (roomIsFull(booking, others)) {
          throw new BookingRefused("This room is already booked for the given period of time");
        }
        // The guest's details are saved on the booking itself (see addBooking),
        // so reusing an email never changes another booking's name/vessel/etc.
        // The shared guests row for the email is only created or refreshed.
        await upsertGuest(booking, client);
        await addBooking(booking, client);
        await noteBooking(booking.booking_id, client);
      });
      priorityQueue.enqueue(booking);
      tellStaffMealsChanged();
      emailIsKnown(booking.booking_id);
      resolve(booking.booking_id);
    } catch (error) {
      if (!(error instanceof BookingRefused)) console.log(error);
      reject(error);
    }
  });
}

// Said to the staff member as it is.
export class BookingRefused extends Error {}

type Stay = { checkin: Date; checkout: Date };

const GUESTS_PER_ROOM = 4;

const isThere = (stay: Stay, time: Date) => stay.checkin <= time && stay.checkout > time;

// Whether the room would hold too many guests at any moment of the stay. `before` is the stay as it
// was until now: that time belongs to the guest already, so only the added time is checked.
function roomIsFull(stay: Stay, others: Stay[], before?: Stay): boolean {
  const arrivals = [stay, ...others].map((other) => other.checkin);
  if (before) arrivals.push(before.checkout);
  return arrivals
    .filter((time) => isThere(stay, time) && !(before && isThere(before, time)))
    .some((time) => others.filter((other) => isThere(other, time)).length >= GUESTS_PER_ROOM);
}

// "Book Now" pressed twice, or a second time because the first answer got lost.
function isSameBooking(a: any, b: any): boolean {
  const text = (value: any) => String(value ?? "").trim().toLowerCase();
  return (
    a.checkin.getTime() === b.checkin.getTime() &&
    a.checkout.getTime() === b.checkout.getTime() &&
    text(a.name) === text(b.name) &&
    text(a.phone) === text(b.phone)
  );
}

export async function editBookingData(bookingData: {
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
  // The room the form was opened with. Older pages don't send it.
  originalRoom?: string;
  // The desk was warned that the new room is full for some of the time, and moves the guest anyway.
  fullRoomAccepted?: boolean;
}): Promise<void> {
  bookingData.checkin = new Date(bookingData.checkin);
  bookingData.checkout = new Date(bookingData.checkout);
  const now = new Date();
  let previousEmail: string | null = null;
  let changedRooms = false;
  let ordersMoved = false;

  await withTransaction(async (client) => {
    const website_code = await lockWebsiteBooking(bookingData.bookingId, client);
    const stored = (await lockBooking(bookingData.bookingId, client)).rows[0];
    if (!stored) {
      const left = (await fetchBookingByBookingId(bookingData.bookingId)).rows.length > 0;
      throw new BookingRefused(
        left
          ? "This stay is over and is now in Check Logs. Please make a new booking."
          : "This booking is not there any more. Please reload the page."
      );
    }
    if (bookingData.originalRoom && bookingData.originalRoom !== stored.room) {
      throw new BookingRefused(`This guest is in room ${stored.room} by now. Please reload the page.`);
    }
    previousEmail = stored.guest_email;
    // The forms only have whole minutes. A time that nobody changed keeps its seconds: they join the two
    // parts of a stay that changed rooms (see below).
    const untouched = (typed: Date, saved: Date) => (typed.getTime() === wholeMinute(saved.getTime()) ? saved : typed);
    bookingData.checkin = untouched(bookingData.checkin, stored.checkin);
    bookingData.checkout = untouched(bookingData.checkout, stored.checkout);
    const newRoom = bookingData.room !== stored.room;
    changedRooms = newRoom && stored.checkin <= now && bookingData.checkin <= now && bookingData.checkout > now;
    // A guest who is late and still on the way has not been in the old room.
    if (changedRooms && (await isOnTheWay(bookingData.bookingId, client))) changedRooms = false;

    await lockRoom(bookingData.room, client);
    const stay = { room: bookingData.room, checkin: changedRooms ? now : bookingData.checkin, checkout: bookingData.checkout };
    const others = (await findConflict(stay, client)).rows.filter((other: any) => other.booking_id !== bookingData.bookingId);
    const before = newRoom ? undefined : { checkin: stored.checkin, checkout: stored.checkout };
    const clash = websiteClash(bookingData.room, { ...stay, remarks: bookingData.remarks, website_code }, others, before);
    if (clash) throw new BookingRefused(clash);
    const accepted = newRoom && bookingData.fullRoomAccepted === true;
    if (!accepted && roomIsFull(stay, others, before)) {
      throw new BookingRefused("Four guests already share this room for some of this time.");
    }

    // The stay goes on in the new room under the same number, so its orders, trips, ID photo and the
    // guest's sign-in go along. The time in the old room becomes a booking of its own that ends now.
    // The seconds in its check-out tell the bookings charts that the guest only changed rooms (see
    // models/staysSql.ts).
    await editGuestData({ ...bookingData, checkin: stay.checkin }, client);
    if (changedRooms) {
      const past = { ...bookingData, booking_id: uuidv4(), room: stored.room, checkout: now };
      await addBooking(past, client);
      await leavePastMeals(bookingData.bookingId, past.booking_id, client);
      ordersMoved = await moveOpenOrders(bookingData.bookingId, bookingData.room, client);
    }
    const { guest_name: name, guest_phone: phone, guest_email: email } = stored;
    await followOnWebsite(bookingData.bookingId, { ...stored, name, phone, email }, { ...bookingData, phone: String(bookingData.phone) }, client);
  });

  if (!changedRooms) updateWelcomeEmail({ ...bookingData, booking_id: bookingData.bookingId }, previousEmail);
  if (!sameAddress(bookingData.email, previousEmail)) emailIsKnown(bookingData.bookingId);
  if (ordersMoved) tellStaffOrdersChanged();
  await bookingChanged(bookingData.bookingId);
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
    const website_code = await websiteCodeOf(formData.booking_id, pool);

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

          // Exclude fully occupied rooms, and those where a guest from the website is or would be alone
          const others = conflicts.filter((other: any) => other.booking_id !== formData.booking_id);
          if (status === "4/4" || websiteClash(currentRoom.room, { ...formData, website_code }, others)) {
            return null;
          }

          return {
            room: currentRoom.room,
            max_people: status,
            conflicts,
            // The page warns before a guest is moved into this room.
            full: roomIsFull(formData, others),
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

const sameAddress = (one: string | null, other: string | null) => (one ?? "").trim().toLowerCase() === (other ?? "").trim().toLowerCase();

// Keeps the waiting email in step with an edited booking. Once it has gone out, an edit
// must not send it again, unless the email address itself was filled in or corrected.
function updateWelcomeEmail(booking: BookingData, previousEmail: string | null) {
  const wasWaiting = priorityQueue.removeById(booking.booking_id) !== undefined;
  const notDueYet = booking.checkin.getTime() > Date.now() + WELCOME_EMAIL_LEAD;
  if (wasWaiting || notDueYet || !sameAddress(booking.email, previousEmail)) {
    priorityQueue.enqueue(booking);
  }
}

// A guest sent the address in WhatsApp. Everything goes on as if the front desk had typed it in.
export async function saveGuestEmail(booking_id: string, email: string) {
  const previousEmail = await withTransaction(async (client) => {
    const stored = (await lockBooking(booking_id, client)).rows[0];
    if (!stored) return email;
    await client.query("UPDATE bookings SET guest_email = $2 WHERE booking_id = $1", [booking_id, email]);
    await client.query(upsertGuestForCheckInQuery, [email, stored.guest_email, booking_id]);
    return stored.guest_email;
  });
  const booking = (await fetchBookingsFrom(new Date())).find((one: BookingData) => one.booking_id === booking_id);
  if (booking) updateWelcomeEmail(booking, previousEmail);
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
  if (isRealEmail(booking.email)) {
    const result = await fetchEmailTemplate("welcome");
    let content: string = result.content;
    content = fillWelcomeText(content, booking);
    const subject = result.subject;
    const mailOptions = {
      from: sender(process.env.NODE_MAIL_FROM_EMAIL),
      to: booking.email.trim(),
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
          tellStaffMealsChanged();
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

export async function addNewRoom(name: string): Promise<string> {
  const room = String(name ?? "").trim();
  if (!room) throw new BookingRefused("Please enter a room number.");
  const known = (await fetchRoom(room)).rows;
  if (known.some((row) => row.active)) throw new BookingRefused("This room already exists.");
  if (known.length > 0) await setIsActive(known[0].room);
  else await newRoom(room);
  return "Room added successfully";
}

export function removeRoom(room: string): Promise<any> {
  return new Promise(async (resolve, reject) => {
    try {
      const bookings = await fetchRoomResv(room);
      if (bookings.some((booking) => booking.checkout > new Date())) {
        reject("no change");
        return;
      }
      await hideRoom(room);
      resolve("Room deleted successfully");
    } catch (error) {
      console.log(error);
      reject("internal server error");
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
// Writes down who deletes what, with the guests' names, before it is gone.
export async function logDeletion(auditData: { user: string; id: string; endpoint: string }): Promise<any> {
  try {
    const newAuditData = { ...auditData, auditId: uuidv4(), time: new Date(), name: "", phone: "" };

    if (auditData.endpoint === "/api/admin/deleteBooking") {
      const bookingData = await fetchBookingDetails(auditData.id);
      newAuditData.name = bookingData[0]?.name ?? "";
      newAuditData.phone = bookingData[0]?.phone ?? "";
    } else if (auditData.endpoint === "/api/movement/deletePassengerFromMovement") {
      const passengerData = await fetchPassengerDetails(auditData.id);
      if (!passengerData[0]?.booking_id) {
        const externalPassengerData = await fetchExternalPassengerDetails(auditData.id);
        newAuditData.name = externalPassengerData[0]?.name ?? "";
        newAuditData.phone = externalPassengerData[0]?.phone ?? "";
      } else {
        const bookingData = await fetchBookingDetails(passengerData[0].booking_id);
        newAuditData.name = bookingData[0]?.name ?? "";
        newAuditData.phone = bookingData[0]?.phone ?? "";
      }
    } else if (auditData.endpoint === "/api/movement/deleteMovementFromMovementId") {
      const movementData = await fetchMovementDetails(auditData.id);
      newAuditData.name = movementData.map((row: any) => row.passenger_name).join(", ");
      newAuditData.phone = movementData.map((row: any) => row.phone).join(", ");
    } else if (auditData.endpoint === "/api/admin/website/cancelWebsiteBooking") {
      Object.assign(newAuditData, await guestOfCode(auditData.id));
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
// Each low rating also says whether staff have followed it up.
export async function fetchAllFeedbackService(): Promise<any> {
  const [feedbacks, followUps] = await Promise.all([fetchAllFeedbackModel(), readFollowUps()]);
  return feedbacks.map((feedback: any) => ({ ...feedback, follow_up: feedback.rating >= 1 && feedback.rating <= 3 ? followUps.get(feedback.rated) ?? null : null }));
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
