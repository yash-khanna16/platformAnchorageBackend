import { guestCompany, guestDetailColumns, guestName, guestPhone, guestRank } from "./guestDetailsSql";

export const getAllGuests = "SELECT * FROM guests";

// LEFT JOIN so a booking is never hidden just because its email has no guests row.
export const getNamedGuests = `
SELECT guests.*, bookings.*, bookings.guest_email AS email, ${guestDetailColumns("bookings", "guests")}
FROM bookings
LEFT JOIN guests ON bookings.guest_email = guests.email`;

// Names and prices as they were when the guest ordered, not those of today's menu.
export const fetchAllOrders = `
SELECT
    o.order_id,
    o.booking_id,
    o.room,
    o.created_at,
    o.status,
    o.remarks,
    o.discount,
    o.platform_fee,
    o.gst,
    o.platform_fee_gst,
    ${guestName("b", "g")} AS name,
    b.guest_email AS email,
    ${guestPhone("b", "g")} AS phone,
    od.name AS item_name,
    od.item_id AS item_id,
    od.qty AS qty,
    od.price AS price
FROM
    orders o
JOIN
    bookings b ON o.booking_id = b.booking_id
LEFT JOIN
    guests g ON b.guest_email = g.email
JOIN
    order_details od ON o.order_id = od.order_id
WHERE
    od.price > 0 OR lower(trim(od.category)) IS DISTINCT FROM 'essentials'; -- a free service is not on the bill
`;


export const addGuestQuery = "INSERT INTO guests (email,name,phone,company,vessel,rank, id)values($1,$2,$3,$4,$5,$6,$7)";

// LEFT JOIN so every booking that counts towards the room's occupancy is listed.
export const fetchResv = `
SELECT bookings.*, guests.*, bookings.guest_email AS email, ${guestDetailColumns("bookings", "guests")}
FROM bookings
LEFT JOIN guests ON guests.email = bookings.guest_email
WHERE bookings.room = $1`;

export const addBookingDetails =
  "insert into bookings(booking_id,checkin,checkout,guest_email,meal_veg,meal_non_veg,remarks,additional_info,room,breakfast,guest_name,guest_phone,guest_company,guest_vessel,guest_rank,guest_id_number)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)";

export const editBookingDetails =
  "update bookings SET checkin=$2,checkout = $3,guest_email = $4,meal_veg = $5,meal_non_veg = $6,remarks = $7,additional_info = $8, breakfast=$10,room=$9,guest_name=$11,guest_phone=$12,guest_company=$13,guest_vessel=$14,guest_rank=$15,guest_id_number=$16 where booking_id=$1";

export const serverTime = "SELECT current_timestamp AT TIME ZONE 'Asia/Kolkata' AS server_time";

export const fetchAvailRoom = `
SELECT 
  room, 
  CASE 
    WHEN EXISTS (
      SELECT 1
      FROM bookings
      WHERE room = b.room
        AND (
          ($1 <= checkin AND $2 > checkin)  
          OR 
          ($1 < checkout AND $2 >= checkout)  
          OR 
          ($1 >= checkin AND $1 < checkout)  
          OR 
          ($2 > checkin AND $2 <= checkout)
        )
    )
    THEN 'false'
    ELSE 'true'
  END AS condition_met 
FROM bookings b

GROUP BY room
ORDER BY room
`;

export const fetchThisRoom = `SELECT 
COUNT(*) AS conflict_count
FROM bookings
WHERE room = $3
AND (
  ($1 <= checkin AND $2 > checkin)  -- new booking starts before existing booking ends
  OR 
  ($1 < checkout AND $2 >= checkout)  -- new booking ends after existing booking starts
  OR 
  ($1 >= checkin AND $1 < checkout)  -- new booking starts within an existing booking
  OR 
  ($2 > checkin AND $2 <= checkout)  -- new booking ends within an existing booking
);`;

export const fetchGuest = "Select * from guests where email=$1";

export const fetchGuestAnyCase = "SELECT * FROM guests WHERE LOWER(TRIM(email)) = LOWER(TRIM($1::varchar))";

export const lockBookingQuery = "SELECT * FROM bookings WHERE booking_id = $1 FOR UPDATE";

// After a room change: the meals before today were eaten during the time in the old room.
export const leavePastMealsQuery = `
  WITH ticks AS (UPDATE meal_marks SET booking_id = $2 WHERE booking_id = $1 AND day < CURRENT_DATE)
  UPDATE meals SET booking_id = $2 WHERE booking_id = $1 AND date < CURRENT_DATE`;

// After a room change: food that is still on its way goes to the new room.
export const moveOpenOrdersQuery = "UPDATE orders SET room = $2 WHERE booking_id = $1 AND status IN ('Placed', 'Accepted')";

export const fetchRooms = "Select * from rooms where active='true' ORDER BY room";

export const deleteBooking = "DELETE from bookings where booking_id=$1";

export const deleteMealsOfBooking = `
  WITH ticks AS (DELETE FROM meal_marks WHERE booking_id = $1), questions AS (DELETE FROM meal_requests WHERE booking_id = $1)
  DELETE FROM meals WHERE booking_id = $1`;

export const deleteGuestDetails = "DELETE from guests where email=$1";

// LEFT JOIN so the overlap/over-booking check sees every booking in the room,
// matching the occupancy counter on the Manage Rooms page.
// website_code tells the bookings made on the website, see service/website/portal.ts.
export const findRoomConflict = `SELECT 
  b.*,
  w.code AS website_code,
  ${guestDetailColumns("b", "g")}
FROM (
  SELECT * FROM bookings
  UNION ALL
  SELECT * FROM logs
) b
LEFT JOIN guests g ON b.guest_email = g.email
LEFT JOIN website_rooms wr ON wr.booking_id = b.booking_id
LEFT JOIN website_bookings w ON w.id = wr.website_id
WHERE b.room = $3
  AND (
    (b.checkin <= $1 AND b.checkout >= $2)
    OR (b.checkin >= $1 AND b.checkout <= $2)
    OR (b.checkin <= $1 AND b.checkout >= $1 AND b.checkout <= $2)
    OR (b.checkin >= $1 AND b.checkin <= $2 AND b.checkout >= $2)
  );

`;

// Keeps the shared guests row (one per email) in existence and up to date with
// the latest details entered for that email. It never renames or deletes a
// guests row, so other bookings using the email are never orphaned.
export const upsertGuestQuery = `
INSERT INTO guests (email, name, phone, company, vessel, rank, id)
VALUES ($1, $2, $3, $4, $5, $6, $7)
ON CONFLICT (email) DO UPDATE
SET name = EXCLUDED.name,
    phone = EXCLUDED.phone,
    company = EXCLUDED.company,
    vessel = EXCLUDED.vessel,
    rank = EXCLUDED.rank,
    id = EXCLUDED.id`;

export const editGuestQuery = "Update guests set name=$2,phone=$3,company=$4,vessel=$5,rank=$6,id=$7 where email=$1";

export const editGuestEmail = "Update guests set email=$1,name=$2,phone=$3,company=$4,vessel=$5,rank=$6,id=$7 where email=$8";

// A guest from the website has the room alone, so it counts as full.
export const findRoom =
  "SELECT r.room , CASE WHEN COUNT(w.booking_id) > 0 THEN 4 ELSE COUNT(b.room) END AS status FROM rooms r LEFT JOIN bookings b ON r.room = b.room  AND $1 BETWEEN b.checkin AND b.checkout LEFT JOIN website_rooms w ON w.booking_id = b.booking_id where r.active='true' GROUP BY r.room ORDER BY room";

export const addRoom = "insert into rooms (room,active) values($1,'true')";

export const getRoom = "SELECT * FROM rooms WHERE LOWER(TRIM(room)) = LOWER($1::varchar) ORDER BY active DESC";

export const setActive = "update rooms set active='true' where room =$1";

export const hideThisRoom = "update rooms set active='false' where room =$1";

export const EmailTemplate = "UPDATE emails set content=$2, subject=$3 where template_name=$1";

export const GetEmailTemplate = "SELECT content, subject from emails where template_name = $1";

export const getUpcoming = `
  SELECT CASE 
    WHEN EXISTS (
      SELECT 1 
      FROM bookings 
      WHERE (checkin >= NOW() 
        AND checkin <= NOW() + INTERVAL '6 hours') 
        AND room = $1
    ) THEN TRUE
    ELSE FALSE
  END as upcoming
`;

export const fetchBookingByBookingIdQuery = `  SELECT * FROM bookings WHERE booking_id = $1 UNION SELECT * FROM logs WHERE booking_id = $1;`;

export const fetchBookingsFromQuery = `
  SELECT bookings.*, bookings.guest_email AS email, ${guestDetailColumns("bookings", "guests")}
  FROM bookings LEFT JOIN guests ON bookings.guest_email = guests.email
  WHERE bookings.checkin > $1 AND bookings.guest_email IS NOT NULL;
`;

export const insertMealByBookingID = `INSERT INTO meals (booking_id, date, breakfast_veg, breakfast_nonveg, lunch_veg, lunch_nonveg, dinner_veg, dinner_nonveg) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`;

export const fetchMealsByDateQuery = `
    SELECT 
        COALESCE(m.booking_id, b.booking_id) AS booking_id,
        COALESCE(m.date, $1) AS date,
        COALESCE(m.breakfast_veg, 0) AS breakfast_veg,
        COALESCE(m.breakfast_nonveg, 0) AS breakfast_nonveg,
        COALESCE(m.lunch_veg, 0) AS lunch_veg,
        COALESCE(m.lunch_nonveg, 0) AS lunch_nonveg,
        COALESCE(m.dinner_veg, 0) AS dinner_veg,
        COALESCE(m.dinner_nonveg, 0) AS dinner_nonveg,
        b.checkin,
        b.checkout,
        b.room,
        ${guestName("b", "g")} AS name,
        ${guestCompany("b", "g")} AS company
    FROM bookings AS b
    LEFT JOIN meals AS m ON b.booking_id = m.booking_id AND m.date = $1
    LEFT JOIN guests AS g ON b.guest_email = g.email
    WHERE b.checkin::date <= $1::date AND b.checkout::date >= $1::date
      -- on the day of a room change the guest is listed once, with the new room (the seconds: see staysSql.ts)
      AND NOT (m.booking_id IS NULL AND EXTRACT(SECOND FROM b.checkout) > 0 AND b.checkout::date = $1::date);`;

export const fetchMealsByBookingIdQuery = `SELECT * FROM meals where booking_id = $1 ORDER BY date`;

export const fetchMealsByBookingIdAnDateQuery = `SELECT * FROM meals where booking_id = $1 AND date=$2::date`;

export const fetchBookingLogsQuery = `
SELECT logs.*, guests.*, logs.guest_email AS email, ${guestDetailColumns("logs", "guests")}
FROM logs
LEFT JOIN guests ON guests.email = logs.guest_email`;

export const addToAuditLogs = "insert into audit_logs(audit_id,time,author,api_call,name,phone)values($1,$2,$3,$4,$5,$6)";

export const getAuditLogsServiceQuery = "select * from audit_logs ";

// LEFT JOIN so the booking is found even if its email has no guests row.
export const fetchBookingDetailsQuery = `
SELECT bookings.*, guests.*, bookings.guest_email AS email, ${guestDetailColumns("bookings", "guests")}
FROM bookings
LEFT JOIN guests ON guests.email = bookings.guest_email
WHERE bookings.booking_id = $1`;

export const fetchPassengerDetailsQuery = "SELECT * FROM passengers where passenger_id=$1";

export const fetchExternalPassengerDetailsQuery = "SELECT * FROM external_passenger where passenger_id=$1";

// A stay can be in both tables for a while, with a small difference. Its rating is listed once.
const eachStayOnce = `(
  SELECT * FROM bookings
  UNION ALL
  SELECT * FROM logs WHERE NOT EXISTS (SELECT 1 FROM bookings WHERE bookings.booking_id = logs.booking_id)
)`;

// Until 29 Dec 2026 a popup of the guest app saved 0 instead of the guest's stars, and lost the
// comment too. Those rows say nothing about the stay.
export const fetchAllFeedbackQuery = `
  SELECT 
    f.type, 
    ${guestName("b", "g")} AS name, 
    b.room, 
    ${guestPhone("b", "g")} AS phone,
    f.type || ':' || f.booking_id AS rated,
    f.rating, 
    f.comment, 
    f.last_modified  
  FROM feedback AS f 
  JOIN ${eachStayOnce} AS b ON f.booking_id = b.booking_id 
  LEFT JOIN guests AS g ON b.guest_email = g.email
  WHERE f.rating BETWEEN 1 AND 5
`;


export const fetchAllOrderFeedbackQuery = `
  SELECT 
    'order' AS type, 
    ${guestName("b", "g")} AS name, 
    o.room, 
    ${guestPhone("b", "g")} AS phone,
    'order:' || o.order_id AS rated,
    o.order_id, 
    o.rating, 
    o.feedback AS comment, 
    to_timestamp(o.created_at::bigint / 1000) AS last_modified 
  FROM orders AS o 
  JOIN ${eachStayOnce} AS b ON b.booking_id = o.booking_id 
  LEFT JOIN guests AS g ON b.guest_email = g.email
  WHERE o.rating != -1
`;

export const fetchBookingDataForRoomQuery=`
SELECT 
    bookings.booking_id,
    ${guestName("bookings", "guests")} AS name,
    ${guestRank("bookings", "guests")} AS rank,
    ${guestCompany("bookings", "guests")} AS company,
    guests.email
FROM bookings
JOIN guests 
    ON bookings.guest_email = guests.email
WHERE bookings.room = $1
  AND CURRENT_TIMESTAMP BETWEEN bookings.checkin AND bookings.checkout;
`;
