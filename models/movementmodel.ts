import { editMovementDetailsType, movementDetailsType } from "../types/movement";
import pool, { withTransaction } from "../db";
import {
  addCarQuery,
  addDriverQuery,
  checkConflictQuery,
  fetchClashesQuery,
  deleteCarQuery,
  deleteDriverQuery,
  fetchAllCarsQuery,
  fetchAllDriversQuery,
  fetchAvailableCarsQuery,
  fetchAvailableDriversQuery,
  fetchCarTripsQuery,
  fetchDriverTripsQuery,
  fetchMovementByBookingIdQuery,
  fetchMovementQuery,
  deleteMovementByBookingIdQueryFromPassengers,
  deleteMovementByBookingIdQueryFromPassengersLog,
  fetchMovementQueryByMovementId,
} from "./movementqueries";
import { v4 as uuidv4 } from "uuid";

export async function fetchMovementModel() {
  try {
    const result = await pool.query(fetchMovementQuery);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function addMovementModel(details: movementDetailsType) {
  const {
    pickup_location,
    pickup_time,
    return_time,
    drop_location,
    driver,
    car_number,
    passengers,
  } = details;

  const movement_id = uuidv4();



  try {
    // First query: Insert into movement table
    const queryMovement = `
          INSERT INTO movement
          (movement_id, pickup_location, pickup_time, return_time, car_number, driver, drop_location)
          VALUES
          ($1, $2, $3, $4, $5, $6, $7)
      `;
    const paramsMovement = [
      movement_id,
      pickup_location,
      pickup_time,
      return_time,
      car_number,
      driver,
      drop_location,
    ];

    await pool.query(queryMovement, paramsMovement);

    for (let index = 0; index < passengers.length; index++) {
      const passenger = passengers[index];
      const passenger_id = uuidv4();
      const booking_id = passenger.booking_id;
      const company = booking_id ? null : passenger.company || null;
      const phone = booking_id ? null : passenger.phone || null;
      const remark = passenger.remark;
      const name = booking_id ? null : passenger.name || null;
      const rank = passenger.rank;

      const queryPassengerMovement = `
              INSERT INTO passengers
              (movement_id, booking_id, passenger_id, remark)
              VALUES
              ($1, $2, $3, $4)
          `;
      const paramsPassengerMovement = [movement_id, booking_id, passenger_id, remark];

      await pool.query(queryPassengerMovement, paramsPassengerMovement);

      if (!booking_id) {
        const queryPassenger = `
                INSERT INTO external_passenger
                (passenger_id, company, phone, name, movement_id,rank)
                VALUES
                ($1, $2, $3, $4, $5,$6)
            `;
        const paramsPassenger = [passenger_id, company, phone, name, movement_id, rank];
        await pool.query(queryPassenger, paramsPassenger);
      }
    }
    return { message: "Movement added successfully!" };
  } catch (error) {
    console.error("Error adding movement:", error);
    return { message: "Error adding movement" };
  }
}

// The same people from the same place at the same time, with the same driver and car.
export async function isSavedAlready({ pickup_location, pickup_time, drop_location, driver, car_number, passengers }: movementDetailsType): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT array_agg(coalesce(p.booking_id, e.name, '')) AS people
     FROM movement m JOIN passengers p USING (movement_id) LEFT JOIN external_passenger e USING (passenger_id)
     WHERE m.pickup_time = $1 AND m.pickup_location = $2 AND m.drop_location = $3 AND m.driver = $4 AND m.car_number = $5
     GROUP BY m.movement_id`,
    [pickup_time, pickup_location, drop_location, driver, car_number]
  );
  const same = (people: string[]) => [...people].sort().join("\n");
  const people = passengers.map(({ booking_id, name }) => booking_id || name || "");
  return rows.some((trip: { people: string[] }) => same(trip.people) === same(people));
}

export async function checkConflict(
  driver: string,
  car: string,
  pickup_time: string,
  return_time: string
) {
  try {

    const result = await pool.query(checkConflictQuery, [driver, car, pickup_time, return_time]);
    return result;
  } catch (error) {
    throw error;
  }
}

export function fetchClashesModel(movement_id: string) {
  return pool.query(fetchClashesQuery, [movement_id]);
}

export async function editMovementModel(details: editMovementDetailsType) {
  const {
    movement_id,
    pickup_location,
    pickup_time,
    return_time,
    drop_location,
    driver,
    car_number,
    passengers,
  } = details;

  try {
    // Update the movement
    const updateMovementQuery = `
      UPDATE movement
      SET 
        pickup_location = $2,
        pickup_time = $3,
        return_time = $4,
        drop_location = $5,
        driver = $6,
        car_number = $7
      WHERE
        movement_id = $1
    `;
    await pool.query(updateMovementQuery, [
      movement_id,
      pickup_location,
      pickup_time,
      return_time,
      drop_location,
      driver,
      car_number,
    ]);

    // Upsert each passenger and update passenger_movement
    for (const passenger of passengers) {
      let { passenger_id, booking_id, company, phone, remark, name, rank } = passenger;



      if (!passenger_id) {
        passenger_id = uuidv4();
      }
      if (booking_id) {
        name = company = phone = null;
      }
      // Upsert passenger
      if (!booking_id) {
        const upsertPassengerQuery = `
          INSERT INTO external_passenger (passenger_id, company, phone, name, movement_id,rank)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (passenger_id) DO UPDATE
          SET 
            company = EXCLUDED.company,
            phone = EXCLUDED.phone,
            name = EXCLUDED.name,
            movement_id = EXCLUDED.movement_id,
            rank = EXCLUDED.rank;
        `;
        await pool.query(upsertPassengerQuery, [passenger_id, company, phone, name, movement_id, rank]);
      }

      console.log(passenger)

      const upsertPassengerMovementQuery = `
        INSERT INTO passengers (passenger_id, booking_id, movement_id, remark)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (passenger_id) DO UPDATE
        SET 
          booking_id = EXCLUDED.booking_id,
          remark = EXCLUDED.remark;
      `;
      await pool.query(upsertPassengerMovementQuery, [
        passenger_id,
        booking_id,
        movement_id,
        remark,
      ]);
    }

    return { message: "Movement updated successfully!" };
  } catch (error) {
    console.error("Error updating movement:", error);
    throw new Error("Error updating movement");
  }
}

export async function fetchAvailableCarsModel(pickup_time: string, return_time: string) {
  try {

    const result = await pool.query(fetchAvailableCarsQuery, [pickup_time, return_time]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function fetchAvailableDriversModel(pickup_time: string, return_time: string) {
  try {

    const result = await pool.query(fetchAvailableDriversQuery, [pickup_time, return_time]);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function addCarModel(name: string, number: string) {
  try {
    const result = await pool.query(addCarQuery, [name, number]);
    if (result.rowCount === 0) {
      return { message: "A car with this number already exists.", exists: true };
    }
    return { message: "Car added successfully!" };
  } catch (error) {
    throw error;
  }
}
export async function deleteCarModel(number: string) {
  try {
    const result = await pool.query(deleteCarQuery, [number]);
    return { message: "Car deleted successfully!" };
  } catch (error) {
    throw error;
  }
}
export async function fetchCarTripsModel(number: string) {
  const result = await pool.query(fetchCarTripsQuery, [number]);
  return result.rows[0];
}
export async function fetchDriverTripsModel(name: string) {
  const result = await pool.query(fetchDriverTripsQuery, [name]);
  return result.rows[0];
}
export async function addDriverModel(name: string, phone: string) {
  try {
    const result = await pool.query(addDriverQuery, [name, phone]);
    if (result.rowCount === 0) {
      return { message: "A driver with this name already exists.", exists: true };
    }
    return { message: "Driver added successfully!" };
  } catch (error) {
    throw error;
  }
}
export async function deleteDriverModel(name: string) {
  try {
    const result = await pool.query(deleteDriverQuery, [name]);
    return { message: "Driver deleted successfully!" };
  } catch (error) {
    throw error;
  }
}

export async function deletePassengerFromMovementModel(movementId: string, passengerId: string) {
  return withTransaction(async (client) => {
    await client.query("SELECT 1 FROM movement WHERE movement_id = $1 FOR UPDATE", [movementId]);
    // A trip without passengers is not shown anywhere, but keeps its driver and car busy.
    const { rows } = await client.query("SELECT passenger_id FROM passengers WHERE movement_id = $1", [movementId]);
    if (rows.length === 1 && rows[0].passenger_id === passengerId) {
      return { message: "This is the only passenger. Save another one first, or delete the whole trip." };
    }
    await client.query("DELETE FROM external_passenger WHERE passenger_id = $1", [passengerId]);
    await client.query("DELETE FROM passengers WHERE passenger_id = $1", [passengerId]);
    return { message: "Passenger and related records deleted successfully." };
  });
}

export async function fetchAllCarsModel() {
  try {
    const result = await pool.query(fetchAllCarsQuery);
    return result.rows;
  } catch (error) {
    console.log("Error fetching all cars model: ", error);
    throw new Error("Error fetching all cars");
  }
}
export async function fetchAllDriversModel() {
  try {
    const result = await pool.query(fetchAllDriversQuery);
    return result.rows;
  } catch (error) {
    console.log("Error fetching all drivers model: ", error);
    throw new Error("Error fetching all drivers");
  }
}

export async function deleteMovementModel(movementId: string) {
  try {
    // Delete external passengers if booking_id is null
    const deleteExternalPassengersQuery = `
      DELETE FROM external_passenger
      WHERE movement_id = $1;
    `;
    await pool.query(deleteExternalPassengersQuery, [movementId]);

    // Delete passengers associated with the movement
    const deletePassengersQuery = `
      DELETE FROM passengers
      WHERE movement_id = $1
    `;
    await pool.query(deletePassengersQuery, [movementId]);

    // Delete the movement itself
    const deleteMovementQuery = `
      DELETE FROM movement
      WHERE movement_id = $1
    `;
    await pool.query(deleteMovementQuery, [movementId]);

    return { message: "Movement and related data deleted successfully!" };
  } catch (error) {
    console.error("Error deleting movement and related data:", error);
    throw new Error("Error deleting movement and related data");
  }
}
export async function fetchMovementByBookingIdModel(bookingId: string) {
  try {
    const result = await pool.query(fetchMovementByBookingIdQuery, [bookingId]);
    return result.rows;
  } catch (error) {
    console.error("Error fetching movement by booking id", error);
    throw new Error("Error fetching movement by booking id");
  }
}
export async function deleteMovementByBookingIdModel(bookingId: string) {
  try {
    const data = await pool.query(fetchMovementByBookingIdQuery, [bookingId]);

    // Ensure data.rows is an array before proceeding
    if (!Array.isArray(data.rows)) {
      throw new Error("Expected data.rows to be an array");
    }

    await pool.query(deleteMovementByBookingIdQueryFromPassengers, [bookingId]);
    await pool.query(deleteMovementByBookingIdQueryFromPassengersLog, [bookingId]);



    for (const movement of data.rows) {
      const movementId = movement.movement_id;
      const content = await pool.query(fetchMovementQueryByMovementId, [movementId]);

      if (content.rows.length === 0) {
        const deleteMovementQuery = `DELETE FROM movement WHERE movement_id = $1`;
        await pool.query(deleteMovementQuery, [movementId]);
      }
    }

    return data.rows;
  } catch (error) {
    console.error("Error fetching movement by booking id", error);
    throw new Error("Error fetching movement by booking id");
  }
}

