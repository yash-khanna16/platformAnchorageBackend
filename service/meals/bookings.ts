// What a changed booking does to the meals that are planned for it.
import pool from "../../db";
import { tellStaffMealsChanged } from "../../socket";
import { dayOf } from "../ordering/hours";
import { getOrderingSettings } from "../ordering/settings";
import { MEALS, timesOn } from "./times";

// Plates for a time when the guest has left, or is not there yet, are taken off the list. The page
// then shows them as a change, if the kitchen knew them. A meal that is ticked was eaten and stays.
async function dropMissedMeals(booking_id: string) {
  const { rows } = await pool.query("SELECT checkin, checkout FROM bookings WHERE booking_id = $1", [booking_id]);
  if (!rows[0]) return;
  const [now, checkin, checkout] = [Date.now(), rows[0].checkin.getTime(), rows[0].checkout.getTime()];
  const { buffets } = await getOrderingSettings();

  const planned = await pool.query(
    `SELECT to_char(m.date, 'YYYY-MM-DD') AS day,
       ARRAY(SELECT meal FROM meal_marks k WHERE k.booking_id = m.booking_id AND k.day = m.date AND k.came_at IS NOT NULL) AS eaten
     FROM meals m WHERE m.booking_id = $1`,
    [booking_id]
  );
  for (const { day, eaten } of planned.rows) {
    const times = timesOn(buffets, day);
    const missed = MEALS.filter((meal) => {
      const span = times[meal];
      const gone = span ? span.from >= checkout : day > dayOf(checkout);
      const notYet = checkin > now && (span ? span.to <= checkin : day < dayOf(checkin));
      return (gone || notYet) && !eaten.includes(meal);
    });
    if (missed.length === 0) continue;
    const zeros = missed.flatMap((meal) => [`${meal}_veg = 0`, `${meal}_nonveg = 0`]).join(", ");
    await pool.query(
      `UPDATE meals SET ${zeros}, decided = ARRAY(SELECT meal FROM unnest(decided) AS meal WHERE NOT meal = ANY($3))
       WHERE booking_id = $1 AND date = $2::date`,
      [booking_id, day, missed]
    );
  }
}

// Never throws: the booking itself is saved already.
export async function bookingChanged(booking_id: string) {
  await dropMissedMeals(booking_id).catch((error) => console.error("Planned meals could not follow a changed booking:", error));
  tellStaffMealsChanged();
}
