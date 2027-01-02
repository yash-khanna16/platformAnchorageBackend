// Online check-in, on the guest's own phone or on the phone at the front desk.
//
// Anybody can type a room number, so it shows only who still has to check in there: a short
// name, the rank and a partly hidden email. Each of them can check in once.
//
// Or on the way to us, behind the guest's personal link. Then the booking keeps its planned arrival
// until the guest is there: the front desk says so (see service/messages/arrivals.ts), or the guest
// types the room number like everybody else and finds only the photos done already.
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import pool, { withTransaction } from "../../db";
import { tellStaffMealsChanged } from "../../socket";
import { upsertGuestForCheckInQuery } from "../../models/cosqueries";
import { guestName, guestRank, hasArrived } from "../../models/guestDetailsSql";
import { arrive, noteCheckIn } from "../messages/arrivals";
import { behindLink } from "../messages/link";
import { BadInput } from "./errors";
import { planCheckInEmail } from "./followups";
import { oncePerPerson, personKey, shortNames, tokenFor } from "./guest";
import { isRealEmail } from "./mail";

// The staff app and the daily clean-up cut this off again to find the file.
const STORAGE = "https://platformanchoragectp.s3.amazonaws.com/";
const addressOf = (photo: string) => STORAGE + photo;

type Guest = { booking_id: string; name: string; rank: string; email: string; document_url: string | null; arrived: boolean };
type Refused = { ok: false; reason: "gone" };
const GONE: Refused = { ok: false, reason: "gone" };

// The room somebody typed, or the code of a personal link.
export type Place = { room: string } | { code: string };

// In a room everybody whose stay is on, or begins in the next six hours. Behind a link the guest it
// belongs to and who comes along. Locked in an order that never changes, so that people who finish at
// the same moment wait for each other and don't fail.
async function guestsAt(place: Place, db: Pick<PoolClient, "query"> = pool, lock = false): Promise<Guest[]> {
  const [which, value] =
    "room" in place
      ? ["trim(s.room) = $1 AND s.checkin <= now() + interval '6 hours'", place.room.trim()]
      : ["s.booking_id = ANY($1)", (await behindLink(place.code, db)).filter((guest) => !guest.arrived).map((guest) => guest.booking_id)];
  const { rows } = await db.query(
    `SELECT s.booking_id, coalesce(${guestName("s", "g")}, '') AS name, coalesce(${guestRank("s", "g")}, '') AS rank,
       coalesce(s.guest_email, '') AS email, s.document_url, ${hasArrived("s", "a")} AS arrived
     FROM bookings s LEFT JOIN guests g ON g.email = s.guest_email LEFT JOIN arrivals a ON a.booking_id = s.booking_id
     WHERE ${which} AND s.checkout > now()
     ORDER BY ${lock ? "s.booking_id FOR UPDATE OF s" : "s.checkin, s.booking_id"}`,
    [value]
  );
  return rows;
}

// Everybody without an ID, and at a room also whoever sent it on the way and is not there yet.
const waits = (guest: Guest, place: Place) => !guest.document_url || ("room" in place && !guest.arrived);
const waitingAt = async (place: Place) => oncePerPerson((await guestsAt(place)).filter((guest) => waits(guest, place)));

// "ra•••@example.com"
function partlyHidden(email: string): string {
  const at = email.lastIndexOf("@");
  return `${email.slice(0, at > 2 ? 2 : 1)}•••${email.slice(at)}`;
}

export async function whoIsWaiting(room: string) {
  const guests = await waitingAt({ room });
  const names = shortNames(guests);
  return {
    people: guests.map((guest, index) => ({
      id: personKey(guest),
      name: names[index],
      rank: guest.rank.trim(),
      email: isRealEmail(guest.email) ? partlyHidden(guest.email.trim()) : null,
      done: Boolean(guest.document_url), // the ID came on the way
    })),
  };
}

// Gives a photo its name in the storage. It is written down here before the file is saved, so
// that every file is found again when it has to be deleted.
export async function namePhoto(place: Place, person: string, type: string): Promise<{ ok: true; name: string } | Refused> {
  const guest = (await waitingAt(place)).find((one) => personKey(one) === person);
  if (!guest) return GONE;
  const name = `checkin/${randomUUID()}.${type}`;
  await pool.query("INSERT INTO checkin_photos (name, booking_id) VALUES ($1, $2)", [name, guest.booking_id]);
  return { ok: true, name };
}

type CheckIn = {
  person: string;
  front: string;
  back: string | null;
  email: string | null; // only when the guest typed one
  signIn: boolean; // on the guest's own phone, so that the first order asks nothing
};

export async function checkIn(place: Place, { person, front, back, email, signIn }: CheckIn): Promise<{ ok: true; token?: string } | Refused> {
  const arrived = "room" in place;
  const done = await withTransaction(async (db) => {
    const guest = (await guestsAt(place, db, true)).find((one) => personKey(one) === person);
    if (!guest) return null;

    const photos = back ? [front, back] : [front];
    const { rowCount } = await db.query("SELECT 1 FROM checkin_photos WHERE booking_id = $1 AND name = ANY($2)", [guest.booking_id, photos]);
    if (rowCount !== photos.length) throw new BadInput("The photos are missing.");

    // The same photos once more: the first answer got lost on the way to the phone.
    if (!waits(guest, place)) return guest.document_url === addressOf(front) ? { guest, first: false } : null;
    if (arrived && !email && !isRealEmail(guest.email)) throw new BadInput("The email is missing.");

    await db.query(
      `UPDATE bookings SET document_url = $2, document_url_back = $3, guest_email = coalesce($4, guest_email), checkin = CASE WHEN $5 THEN now() ELSE checkin END
       WHERE booking_id = $1`,
      [guest.booking_id, addressOf(front), back && addressOf(back), email, arrived]
    );
    await noteCheckIn(guest.booking_id, arrived, db);
    if (email) await db.query(upsertGuestForCheckInQuery, [email, guest.email, guest.booking_id]);
    return { guest, first: true };
  });
  if (!done) return GONE;

  const { guest, first } = done;
  if (first && arrived) planCheckInEmail(guest.booking_id);
  tellStaffMealsChanged(); // the meal list says when somebody arrived
  return signIn ? { ok: true, token: tokenFor(guest) } : { ok: true };
}

// The ID came on the way, so this is the same as the button Arrived in the staff app. Nobody is signed in
// by it: a photo of an ID was asked for that, and here is only a room number.
export async function arriveWithId(room: string, person: string, email: string | null): Promise<{ ok: true } | Refused> {
  const booking_id = await withTransaction(async (db) => {
    const guest = (await guestsAt({ room }, db, true)).find((one) => personKey(one) === person);
    if (!guest?.document_url) return null;
    if (!email && !isRealEmail(guest.email)) throw new BadInput("The email is missing.");
    if (email && !guest.arrived) {
      await db.query("UPDATE bookings SET guest_email = $2 WHERE booking_id = $1", [guest.booking_id, email]);
      await db.query(upsertGuestForCheckInQuery, [email, guest.email, guest.booking_id]);
    }
    return guest.booking_id;
  });
  return booking_id && (await arrive(booking_id)).ok ? { ok: true } : GONE;
}

// Guests are told that their photos are deleted 15 days after the stay. That includes photos they
// replaced and check-ins they never finished. If staff deleted the booking, the photo's own day counts.
// Gives back how many could not be deleted.
export async function deleteOldPhotos(remove: (name: string) => Promise<void>): Promise<number> {
  const { rows } = await pool.query(
    `SELECT p.name
     FROM checkin_photos p LEFT JOIN (
       SELECT booking_id, checkout FROM bookings
       UNION ALL SELECT booking_id, checkout FROM logs
     ) s USING (booking_id)
     WHERE coalesce(s.checkout, p.uploaded_at) < now() - interval '15 days'`
  );
  let failed = 0;
  for (const { name } of rows) {
    try {
      await remove(name);
      await pool.query("DELETE FROM checkin_photos WHERE name = $1", [name]);
    } catch (error) {
      failed++;
      console.error("A photo from check-in could not be deleted, the next run tries again:", error);
    }
  }
  return failed;
}
