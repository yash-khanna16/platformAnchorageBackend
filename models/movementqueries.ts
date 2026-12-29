import { guestCompany, guestName, guestPhone, guestRank } from "./guestDetailsSql";

export const fetchMovementQuery = `SELECT 
    m.movement_id,
    m.pickup_location,
    m.pickup_time,
    m.return_time,
    m.car_number,
    m.driver,
    p.booking_id,
    c.name AS car_name,
    CASE
        WHEN b.booking_id IS NOT NULL OR l.booking_id IS NOT NULL THEN FALSE
        ELSE TRUE
    END AS external_booking,
    CASE
        WHEN b.booking_id IS NOT NULL THEN ${guestName("b", "g")}
        WHEN l.booking_id IS NOT NULL THEN ${guestName("l", "g")}
        ELSE ep.name
    END AS passenger_name,
    CASE
        WHEN b.booking_id IS NOT NULL THEN ${guestRank("b", "g")}
        WHEN l.booking_id IS NOT NULL THEN ${guestRank("l", "g")}
        ELSE ep.rank
    END AS passenger_rank,
    p.passenger_id AS passenger_id,
    CASE
        WHEN b.booking_id IS NOT NULL THEN ${guestPhone("b", "g")}
        WHEN l.booking_id IS NOT NULL THEN ${guestPhone("l", "g")}
        ELSE ep.phone
    END AS phone,
    m.drop_location AS drop_location,
    CASE
        WHEN b.booking_id IS NOT NULL THEN ${guestCompany("b", "g")}
        WHEN l.booking_id IS NOT NULL THEN ${guestCompany("l", "g")}
        ELSE ep.company
    END AS company,
    p.remark
FROM 
    public.movement m
LEFT JOIN 
    public.cars c ON m.car_number = c.number
LEFT JOIN 
    public.passengers p ON m.movement_id = p.movement_id
LEFT JOIN 
    public.bookings b ON p.booking_id = b.booking_id
LEFT JOIN 
    public.logs l ON p.booking_id = l.booking_id
LEFT JOIN 
    public.guests g ON b.guest_email = g.email OR l.guest_email = g.email
LEFT JOIN 
    public.external_passenger ep ON p.passenger_id = ep.passenger_id
WHERE 
    (b.booking_id IS NULL AND l.booking_id IS NULL AND p.passenger_id IS NOT NULL)
    OR (b.booking_id IS NOT NULL OR l.booking_id IS NOT NULL)
ORDER BY m.movement_id, passenger_name;
`;


// "default" stands for a driver or car that is not chosen yet, so it is never taken.
export const checkConflictQuery = `
SELECT *
FROM movement
WHERE
    ((driver = $1 AND driver <> 'default') OR (car_number = $2 AND car_number <> 'default'))
    AND
    (
    ($3 <= pickup_time AND $4 >= pickup_time) OR
    ($3 <= return_time AND $4 >= return_time) OR
    ($3 >= pickup_time AND $4 <= return_time) OR
    ($3 <= pickup_time AND $4 >= return_time) 
    )
`;

// The trips that clash with a saved trip.
export const fetchClashesQuery = `
SELECT other.movement_id
FROM movement trip
JOIN movement other ON other.movement_id <> trip.movement_id
    AND ((other.driver = trip.driver AND other.driver <> 'default') OR (other.car_number = trip.car_number AND other.car_number <> 'default'))
    AND other.pickup_time <= trip.return_time AND other.return_time >= trip.pickup_time
WHERE trip.movement_id = $1
`;

export const fetchAvailableCarsQuery = `
SELECT *
    FROM cars
    WHERE number NOT IN (
        SELECT m2.car_number
        FROM movement m2
        WHERE (
        ($1 <= m2.pickup_time AND $2 >= m2.pickup_time) OR
        ($1 <= m2.return_time AND $2 >= m2.return_time) OR
        ($1 >= m2.pickup_time AND $2 <= m2.return_time) OR
        ($1 <= m2.pickup_time AND $2 >= m2.return_time) 
        )
    );
`;
export const fetchAvailableDriversQuery = `
SELECT *
    FROM drivers
    WHERE name NOT IN (
        SELECT m2.driver
        FROM movement m2
        WHERE (
        ($1 <= m2.pickup_time AND $2 >= m2.pickup_time) OR
        ($1 <= m2.return_time AND $2 >= m2.return_time) OR
        ($1 >= m2.pickup_time AND $2 <= m2.return_time) OR
        ($1 <= m2.pickup_time AND $2 >= m2.return_time) 
        )
    );
`;
// The same name or number counts as existing, whatever its capitals. Then nothing is saved.
export const addCarQuery = `
INSERT INTO cars (name, number)
SELECT $1::varchar, $2::varchar
WHERE NOT EXISTS (SELECT 1 FROM cars WHERE LOWER(TRIM(number)) = LOWER($2::varchar))
ON CONFLICT DO NOTHING
`;

export const deleteCarQuery = "DELETE FROM cars where number = $1";

export const addDriverQuery = `
INSERT INTO drivers (name, phone)
SELECT $1::varchar, $2::varchar
WHERE NOT EXISTS (SELECT 1 FROM drivers WHERE LOWER(TRIM(name)) = LOWER($1::varchar))
ON CONFLICT DO NOTHING
`;

export const deleteDriverQuery = "DELETE FROM drivers WHERE name = $1";

// Trips that are not over yet. A trip without passengers is not shown anywhere in the portal,
// so it still blocks the car and driver but is not counted as a trip.
const openTrips = (match: string) => `
SELECT
    BOOL_OR(m.pickup_time <= CURRENT_TIMESTAMP) AS running,
    COUNT(p.movement_id)::int AS trips,
    MIN(m.pickup_time) FILTER (WHERE p.movement_id IS NOT NULL) AS next_trip
FROM
    movement m
LEFT JOIN
    (SELECT DISTINCT movement_id FROM passengers) p ON p.movement_id = m.movement_id
WHERE
    ${match} AND m.return_time >= CURRENT_TIMESTAMP
`;

export const fetchCarTripsQuery = openTrips("m.car_number = $1");

export const fetchDriverTripsQuery = openTrips("m.driver = $1");

export const fetchAllCarsQuery = `
SELECT
    c.number AS number, c.name AS name,
    CASE WHEN t.running THEN 0 ELSE 1 END AS status,
    t.trips, t.next_trip
FROM
    cars c
CROSS JOIN LATERAL (${openTrips("m.car_number = c.number")}) t
`;

export const fetchAllDriversQuery = `
SELECT
    d.name AS name, d.phone AS phone,
    CASE WHEN t.running THEN 0 ELSE 1 END AS status,
    t.trips, t.next_trip
FROM
    drivers d
CROSS JOIN LATERAL (${openTrips("m.driver = d.name")}) t
`;

export const fetchMovementByBookingIdQuery = `
  SELECT 
    m.movement_id,
    p.booking_id,
    m.car_number,
    m.driver,
    m.pickup_location,
    m.pickup_time,
    m.return_time,
    m.drop_location
  FROM 
    movement AS m
  INNER JOIN 
    passengers AS p
  ON 
    m.movement_id = p.movement_id
  WHERE 
    p.booking_id = $1
  UNION
  SELECT 
    ml.movement_id,
    pl.booking_id,
    ml.car_number,
    ml.driver,
    ml.pickup_location,
    ml.pickup_time,
    ml.return_time,
    ml.drop_location
  FROM 
    movement_logs AS ml
  INNER JOIN 
    passengers_logs AS pl
  ON 
    ml.movement_id = pl.movement_id
  WHERE 
    pl.booking_id = $1
`;
export const deleteMovementByBookingIdQueryFromPassengers = `
DELETE FROM passengers
WHERE booking_id = $1;
  `;
export const deleteMovementByBookingIdQueryFromPassengersLog = `
DELETE FROM passengers_logs
WHERE booking_id = $1;
  `;


export const fetchMovementQueryByMovementId = `SELECT 
    m.movement_id,
    m.pickup_location,
    m.pickup_time,
    m.return_time,
    m.car_number,
    m.driver,
    p.booking_id,
    c.name AS car_name,
    CASE
        WHEN b.booking_id IS NOT NULL THEN FALSE
        ELSE TRUE
    END AS external_booking,
    CASE
        WHEN b.booking_id IS NOT NULL THEN ${guestName("b", "g")}
        ELSE ep.name
    END AS passenger_name,
    p.passenger_id AS passenger_id,
    CASE
        WHEN b.booking_id IS NOT NULL THEN ${guestPhone("b", "g")}
        ELSE ep.phone
    END AS phone,
    m.drop_location AS drop_location,
    CASE
        WHEN b.booking_id IS NOT NULL THEN ${guestCompany("b", "g")}
        ELSE ep.company
    END AS company,
    p.remark
FROM 
    movement m
LEFT JOIN 
    cars c ON m.car_number = c.number
LEFT JOIN 
    passengers p ON m.movement_id = p.movement_id
LEFT JOIN 
    bookings b ON p.booking_id = b.booking_id
LEFT JOIN 
    guests g ON b.guest_email = g.email
LEFT JOIN 
    external_passenger ep ON p.passenger_id = ep.passenger_id
WHERE 
    ((b.booking_id IS NULL AND p.passenger_id IS NOT NULL)
    OR (b.booking_id IS NOT NULL) )
    AND (m.movement_id=$1)
ORDER BY m.movement_id, passenger_name;
`;