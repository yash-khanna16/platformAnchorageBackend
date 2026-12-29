import { QueryResult } from "pg";
import pool, { withTransaction } from "../db";
import {
  getAllGuests,
  getNamedGuests,
  getAdmin,
  addGuestQuery,
  fetchResv,
  addBookingDetails,
  editBookingDetails,
  serverTime,
  fetchThisRoom,
  fetchGuest,
  fetchGuestAnyCase,
  fetchRooms,
  deleteBooking,
  deleteMealsOfBooking,
  findRoomConflict,
  editGuestQuery,
  findRoom,
  addRoom,
  getRoom,
  setActive,
  hideThisRoom,
  EmailTemplate,
  GetEmailTemplate,
  fetchAvailRoom,
  editGuestEmail,
  deleteGuestDetails,
  getUpcoming,
  fetchBookingByBookingIdQuery,
  fetchBookingsFromQuery,
  fetchMealsByDateQuery,
  fetchMealsByBookingIdQuery,
  fetchBookingLogsQuery,
  addToAuditLogs,
  fetchAdminByPass,
  getAuditLogsServiceQuery,
  fetchBookingDetailsQuery,
  fetchPassengerDetailsQuery,
  fetchExternalPassengerDetailsQuery,
  fetchAllFeedbackQuery,
  fetchAllOrderFeedbackQuery,
  fetchAllOrders,
  fetchMealsByBookingIdAnDateQuery as fetchMealsByBookingIdAndDateQuery,
  fetchBookingDataForRoomQuery,
  upsertGuestQuery,
  lockBookingQuery,
  leavePastMealsQuery,
  moveOpenOrdersQuery,
} from "./queries";
import { fetchMovementQueryByMovementId } from "./movementqueries"
import { deleteOnWebsite } from "../service/website/portal";

type Item = {
  name: string;
  qty: number;
  price: number;
  item_id: string;
};

type OrderDataType = {
  order_id: number;
  booking_id: string;
  room: string;
  created_at: string;
  status: string;
  remarks: string;
  items: Item[]; // Updated to include an array of items
  name: string;
  email: string;
  phone: string;
  discount: number;
  platform_fee?: number;
  gst?: number;
  platform_fee_gst?: number;
};

interface OrderData {
  order_id: number;
  booking_id: string;
  room: string;
  created_at: string;
  status: string;
  remarks: string;
  name: string;
  email: string;
  phone: string;
  item_name: string;
  qty: number;
  price: number;
}

interface GuestData {
  email: string;
  name: string;
  phone: string;
  company: string;
  vessel: string;
  rank: string;
  id: string;
  booking_id: string;
  checkin: string;
  checkout: string;
  meal_veg: number;
  meal_non_veg: number;
  booking_remarks: string;
  additional_info: string;
  room: string;
  breakfast: number;
  document_url: string;
  document_url_back: string | null;
  orders: OrderDataType[];
}

export async function fetchAllGuests(): Promise<GuestData[]> {
  try {
    const guestsResult = await pool.query(getNamedGuests);
    const guests = guestsResult.rows;

    // Fetch all orders
    const ordersResult = await pool.query(fetchAllOrders);
    const orders = ordersResult.rows;

    console.log("orders: ", orders)

    // Create a map to aggregate orders by order_id
    const ordersMap: Record<string, OrderDataType> = {};


    orders.forEach((order: any) => {
      const orderId = order.order_id;

      // Check if the order already exists in the ordersMap
      if (!ordersMap[orderId]) {
        // Initialize the order with guest details and an empty items array
        ordersMap[orderId] = {
          order_id: orderId,
          booking_id: order.booking_id,
          room: order.room,
          created_at: order.created_at,
          status: order.status,
          remarks: order.remarks,
          items: [], // Initialize an empty items array
          name: order.name,
          email: order.email,
          phone: order.phone,
          discount: order.discount,
          // pg returns NUMERIC columns as strings (to avoid precision loss),
          // so these need an explicit Number() cast or "+" downstream turns
          // into string concatenation instead of addition.
          platform_fee: Number(order.platform_fee) || 0,
          gst: Number(order.gst) || 0,
          platform_fee_gst: Number(order.platform_fee_gst) || 0,
        };
      }

      // Add item details to the items array for the corresponding order
      ordersMap[orderId].items.push({
        item_id: order.item_id,
        name: order.item_name,
        qty: order.qty,
        price: order.price,
      });
    });

    // Convert the ordersMap to an array
    const combinedOrders = Object.values(ordersMap);

    // Merge orders into guests
    const guestsWithOrders = guests.map((guest: GuestData) => ({
      ...guest,
      orders: combinedOrders.filter(order => order.booking_id === guest.booking_id) || [],
    }));

    return guestsWithOrders;
  } catch (error) {
    console.error(error);
    throw error;
  }
}

export async function fetchGuests(): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(getAllGuests);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function fetchAdmin(adminId: string): Promise<QueryResult<any>> {
  try {
    console.log("hello")
    const result = await pool.query(getAdmin, [adminId]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function addGuestData(guestData: {
  guestEmail: string;
  guestName: string;
  guestPhone: number;
  guestCompany: string;
  guestVessel: string;
  guestRank: string;
  guestId: string;
}): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(addGuestQuery, [
      guestData.guestEmail,
      guestData.guestName,
      guestData.guestPhone,
      guestData.guestCompany,
      guestData.guestVessel,
      guestData.guestRank,
      guestData.guestId,
    ]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function fetchRoomResv(roomNo: string): Promise<any[]> {
  try {
    // Fetch room reservations
    const resvResult = await pool.query(fetchResv, [roomNo]);
    const reservations = resvResult.rows;

    // Fetch all orders related to the room
    const ordersResult = await pool.query(fetchAllOrders);
    const orders = ordersResult.rows;
    console.log("ORDERS: ", orders)

    // Create a map to aggregate orders by order_id
    const ordersMap: Record<string, OrderDataType> = {};

    orders.forEach((order: any) => {
      const orderId = order.order_id;

      // Check if the order already exists in the ordersMap
      if (!ordersMap[orderId]) {
        // Initialize the order with guest details and an empty items array
        ordersMap[orderId] = {
          order_id: orderId,
          booking_id: order.booking_id,
          room: order.room,
          created_at: order.created_at,
          status: order.status,
          remarks: order.remarks,
          items: [], // Initialize an empty items array
          name: order.name,
          email: order.email,
          phone: order.phone,
          discount: order.discount,
          // pg returns NUMERIC columns as strings (to avoid precision loss),
          // so these need an explicit Number() cast or "+" downstream turns
          // into string concatenation instead of addition.
          platform_fee: Number(order.platform_fee) || 0,
          gst: Number(order.gst) || 0,
          platform_fee_gst: Number(order.platform_fee_gst) || 0,
        };
      }

      // Add item details to the items array for the corresponding order
      ordersMap[orderId].items.push({
        name: order.item_name,
        qty: order.qty,
        price: order.price,
        item_id: order.item_id
      });
    });

    // Convert the ordersMap to an array
    const combinedOrders = Object.values(ordersMap);

    // Merge orders into reservations
    const reservationsWithOrders = reservations.map((reservation: any) => ({
      ...reservation,
      orders: combinedOrders.filter(order => order.booking_id === reservation.booking_id) || [],
    }));

    return reservationsWithOrders;
  } catch (error) {
    throw error;
  }
}

// The guest details a booking stores on itself. Missing values are saved as ""
// (not NULL) so a booking never falls back to another stay's details on the
// shared guests row.
export type BookingGuestDetails = {
  name?: string | null;
  phone?: string | number | null;
  company?: string | null;
  vessel?: string | null;
  rank?: string | null;
  guestId?: string | null;
};

function guestDetailParams(details: BookingGuestDetails) {
  const text = (value: string | number | null | undefined) =>
    value === null || value === undefined ? "" : String(value);
  return [
    text(details.name),
    text(details.phone),
    text(details.company),
    text(details.vessel),
    text(details.rank),
    text(details.guestId),
  ];
}

type Client = { query: (text: string, params?: any[]) => Promise<QueryResult<any>> };

// Creates the shared guests row for this email if it does not exist yet, or
// refreshes it with the latest details. Never renames or deletes it.
export async function upsertGuest(
  details: BookingGuestDetails & { email: string },
  client: Client = pool
): Promise<QueryResult<any>> {
  return client.query(upsertGuestQuery, [details.email, ...guestDetailParams(details)]);
}

export async function addBooking(bookingData: BookingGuestDetails & {
  booking_id: string;
  checkin: Date;
  checkout: Date;
  email: string;
  meal_veg: number;
  meal_non_veg: number;
  remarks: string;
  additional: string;
  room: string;
  breakfast: number;
}, client: Client = pool): Promise<QueryResult<any>> {
  try {
    const result = await client.query(addBookingDetails, [
      bookingData.booking_id,
      bookingData.checkin,
      bookingData.checkout,
      bookingData.email,
      bookingData.meal_veg,
      bookingData.meal_non_veg,
      bookingData.remarks,
      bookingData.additional,
      bookingData.room,
      bookingData.breakfast,
      ...guestDetailParams(bookingData),
    ]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function editGuestData(bookingData: {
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
}, client: Client) {
  // The edited details are saved on this booking only. The guests row for the
  // email is created/refreshed, and the old email's row is left alone: renaming
  // or deleting it is what used to change other bookings' names and leave
  // "ghost" bookings that the room list could not show.
  await client.query(editBookingDetails, [
    bookingData.bookingId,
    bookingData.checkin,
    bookingData.checkout,
    bookingData.email,
    bookingData.meal_veg,
    bookingData.meal_non_veg,
    bookingData.remarks,
    bookingData.additional,
    bookingData.room,
    bookingData.breakfast,
    ...guestDetailParams(bookingData),
  ]);
  await upsertGuest(bookingData, client);
}

// Two people who book the same room at the same moment take turns, so both see who is in it.
export function lockRoom(room: string, client: Client) {
  return client.query("SELECT pg_advisory_xact_lock(hashtext('room ' || $1))", [room]);
}

export function lockBooking(bookingId: string, client: Client) {
  return client.query(lockBookingQuery, [bookingId]);
}

export function leavePastMeals(bookingId: string, pastBookingId: string, client: Client) {
  return client.query(leavePastMealsQuery, [bookingId, pastBookingId]);
}

export async function moveOpenOrders(bookingId: string, room: string, client: Client): Promise<boolean> {
  return ((await client.query(moveOpenOrdersQuery, [bookingId, room])).rowCount ?? 0) > 0;
}

export async function getServerTime(): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(serverTime);
    return result.rows[0].server_time;
  } catch (error) {
    throw error;
  }
}

export async function fetchAvailRooms(checkData: {
  checkin: Date;
  checkout: Date;
}): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(fetchAvailRoom, [checkData.checkin, checkData.checkout]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function fetchThisRooms(checkData: {
  checkin: Date;
  checkout: Date;
  room: string;
}): Promise<QueryResult<any>> {

  try {
    const result = await pool.query(fetchThisRoom, [
      checkData.checkin,
      checkData.checkout,
      checkData.room,
    ]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function findGuest(email: string): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(fetchGuest, [email]);
    return result;
  } catch (error) {
    throw error;
  }
}
export function findGuestAnyCase(email: string): Promise<QueryResult<any>> {
  return pool.query(fetchGuestAnyCase, [email]);
}
export async function deleteGuest(email: string): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(deleteGuestDetails, [email]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function fetchAllRooms() {
  try {
    const result = await pool.query(fetchRooms);
    return result.rows;
  } catch (error) {
    throw error;
  }
}

export async function removeBooking(bookingId: string): Promise<QueryResult<any>> {
  try {
    return await withTransaction(async (client) => {
      await deleteOnWebsite(bookingId, client);
      await client.query(deleteMealsOfBooking, [bookingId]);
      return client.query(deleteBooking, [bookingId]);
    });
  } catch (error) {
    throw error;
  }
}

export async function findConflict(checkData: {
  room: string;
  checkin: Date;
  checkout: Date;
}, client: Client = pool): Promise<QueryResult<any>> {
  try {
    const result = await client.query(findRoomConflict, [
      checkData.checkin,
      checkData.checkout,
      checkData.room,
    ]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function editGuest(guestData: {
  guestEmail: string;
  guestName: string;
  guestPhone: number;
  guestCompany: string;
  guestVessel: string;
  guestRank: string;
  guestId: string;
}): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(editGuestQuery, [
      guestData.guestEmail,
      guestData.guestName,
      guestData.guestPhone,
      guestData.guestCompany,
      guestData.guestVessel,
      guestData.guestRank,
      guestData.guestId,
    ]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function updateGuestEmail(guestData: {
  guestEmail: string;
  guestName: string;
  guestPhone: number;
  guestCompany: string;
  guestVessel: string;
  guestRank: string;
  guestOrgEmail: string;
}): Promise<QueryResult<any>> {
  try {

    const result = await pool.query(editGuestEmail, [
      guestData.guestEmail,
      guestData.guestName,
      guestData.guestPhone,
      guestData.guestCompany,
      guestData.guestVessel,
      guestData.guestRank,
      guestData.guestOrgEmail,
    ]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function findInstantRoom(date: Date): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(findRoom, [date]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function newRoom(room: string): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(addRoom, [room]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function fetchRoom(room: string): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(getRoom, [room]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function setIsActive(room: string): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(setActive, [room]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function hideRoom(room: string): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(hideThisRoom, [room]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function editEmailTemplate(
  template: string,
  content: string,
  subject: string
): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(EmailTemplate, [template, content, subject]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function getEmailTemplate(template_name: string): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(GetEmailTemplate, [template_name]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function fetchUpcoming(room: string): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(getUpcoming, [room]);
    return result.rows[0].upcoming;
  } catch (error) {
    throw error;
  }
}

export async function fetchBookingsFrom(time: Date) {
  const result = await pool.query(fetchBookingsFromQuery, [time]);
  return result.rows;
}

export async function fetchBookingByBookingId(bookingID: string): Promise<QueryResult<any>> {
  try {
    const result = await pool.query(fetchBookingByBookingIdQuery, [bookingID]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function updateMealsModel(mealDetailsList: MealDetails[]) {
  try {
    const values = mealDetailsList
      .map((mealDetails, index) => {
        return `(
        $${index * 8 + 1}, $${index * 8 + 2}, $${index * 8 + 3}, $${index * 8 + 4}, 
        $${index * 8 + 5}, $${index * 8 + 6}, $${index * 8 + 7}, $${index * 8 + 8}
      )`;
      })
      .join(",");

    const upsertQuery = `
      INSERT INTO meals (
        booking_id, date, breakfast_veg, breakfast_nonveg, lunch_veg, lunch_nonveg, dinner_veg, dinner_nonveg
      ) VALUES ${values}
      ON CONFLICT (booking_id, date) DO UPDATE
      SET
        breakfast_veg = EXCLUDED.breakfast_veg,
        breakfast_nonveg = EXCLUDED.breakfast_nonveg,
        lunch_veg = EXCLUDED.lunch_veg,
        lunch_nonveg = EXCLUDED.lunch_nonveg,
        dinner_veg = EXCLUDED.dinner_veg,
        dinner_nonveg = EXCLUDED.dinner_nonveg;
    `;

    const params = mealDetailsList.flatMap((mealDetails) => [
      mealDetails.booking_id,
      mealDetails.date,
      mealDetails.breakfast_veg,
      mealDetails.breakfast_nonveg,
      mealDetails.lunch_veg,
      mealDetails.lunch_nonveg,
      mealDetails.dinner_veg,
      mealDetails.dinner_nonveg,
    ]);



    await pool.query(upsertQuery, params);

    // await client.query('COMMIT');
    return { message: "Meals updated successfully!" };
  } catch (error) {
    console.error("Error updating meals:", error);
    throw new Error("Error updating meals");
  }
}
export async function updateMealsModelCOS(mealDetailsList: MealDetails[]) {
  try {
    const values = mealDetailsList
      .map((mealDetails, index) => {
        return `(
        $${index * 9 + 1}, $${index * 9 + 2}, $${index * 9 + 3}, $${index * 9 + 4}, 
        $${index * 9 + 5}, $${index * 9 + 6}, $${index * 9 + 7}, $${index * 9 + 8}, $${index * 9 + 9}
      )`;
      })
      .join(",");

    const upsertQuery = `
      INSERT INTO meals (
        booking_id, date, breakfast_veg, breakfast_nonveg, lunch_veg, lunch_nonveg, dinner_veg, dinner_nonveg, tea
      ) VALUES ${values}
      ON CONFLICT (booking_id, date) DO UPDATE
      SET
        breakfast_veg = EXCLUDED.breakfast_veg,
        breakfast_nonveg = EXCLUDED.breakfast_nonveg,
        lunch_veg = EXCLUDED.lunch_veg,
        lunch_nonveg = EXCLUDED.lunch_nonveg,
        dinner_veg = EXCLUDED.dinner_veg,
        dinner_nonveg = EXCLUDED.dinner_nonveg,
        tea = EXCLUDED.tea;
    `;

    const params = mealDetailsList.flatMap((mealDetails) => [
      mealDetails.booking_id,
      mealDetails.date,
      mealDetails.breakfast_veg,
      mealDetails.breakfast_nonveg,
      mealDetails.lunch_veg,
      mealDetails.lunch_nonveg,
      mealDetails.dinner_veg,
      mealDetails.dinner_nonveg,
      mealDetails.tea, // Include the new tea attribute
    ]);

    await pool.query(upsertQuery, params);

    return { message: "Meals updated successfully!" };
  } catch (error) {
    console.error("Error updating meals:", error);
    throw new Error("Error updating meals");
  }
}


export async function fetchMealsByDateModel(date: string) {
  try {
    const result = await pool.query(fetchMealsByDateQuery, [date]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function fetchMealsByBookingIdModel(bookingId: string) {
  try {
    const result = await pool.query(fetchMealsByBookingIdQuery, [bookingId]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function fetchMealsByBookingIdAnDateModel(bookingId: string, date: Date) {
  try {
    const result = await pool.query(fetchMealsByBookingIdAndDateQuery, [bookingId, date]);
    return result.rows;
  } catch (error) {
    throw error;
  }
}

export async function fetchBookingLogsModel() {
  try {
    const result = await pool.query(fetchBookingLogsQuery);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function addAuditLogsModal(newAuditData: { user: string, endpoint: string, time: Date, auditId: string, name: string, phone: string }) {
  try {
    const result = await pool.query(addToAuditLogs, [newAuditData.auditId, newAuditData.time, newAuditData.user, newAuditData.endpoint, newAuditData.name, newAuditData.phone]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function fetchAdminByPassword(password: string) {
  try {
    const result = await pool.query(fetchAdminByPass, [password]);
    return result.rows;
  } catch (error) {
    throw error;
  }
}
export async function getAuditLogsServiceModel() {
  try {
    const result = await pool.query(getAuditLogsServiceQuery);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function fetchBookingDetails(bookingId: string) {
  try {
    const result = await pool.query(fetchBookingDetailsQuery, [bookingId]);
    return result.rows;
  } catch (error) {
    throw error;
  }
}
export async function fetchPassengerDetails(passengerId: string) {
  try {
    const result = await pool.query(fetchPassengerDetailsQuery, [passengerId]);
    return result.rows;
  } catch (error) {
    throw error;
  }
}
export async function fetchExternalPassengerDetails(passengerId: string) {
  try {
    const result = await pool.query(fetchExternalPassengerDetailsQuery, [passengerId]);
    return result.rows;
  } catch (error) {
    throw error;
  }
}
export async function fetchMovementDetails(movementId: string) {
  try {
    const result = await pool.query(fetchMovementQueryByMovementId, [movementId]);
    return result.rows;
  } catch (error) {
    throw error;
  }
}
export async function fetchAllFeedbackModel() {
  try {
    const resultFeedback = await pool.query(fetchAllFeedbackQuery);
    const resultsOrderFeedback = await pool.query(fetchAllOrderFeedbackQuery);

    console.log("result feedbacK: ", resultFeedback.rows);
    console.log("order feedback: ", resultsOrderFeedback.rows);

    // Combine both results
    const combinedResults = [
      ...resultFeedback.rows,
      ...resultsOrderFeedback.rows,
    ];

    return combinedResults;
  } catch (error) {
    throw error;
  }
}
export async function fetchBookingDataForRoomModal(room:string) {
  try {
    const result = await pool.query(fetchBookingDataForRoomQuery,[room]);
    return result;
  } catch (error) {
    throw error;
  }
}