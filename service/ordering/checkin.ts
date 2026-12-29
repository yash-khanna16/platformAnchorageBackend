// Online check-in, on the guest's own phone or on the phone at the front desk.
//
// Anybody can type a room number, so it shows only who still has to check in there: a short
// name, the rank and a partly hidden email. Each of them can check in once.
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import pool, { withTransaction } from "../../db";
import { tellStaffMealsChanged } from "../../socket";
import { upsertGuestForCheckInQuery } from "../../models/cosqueries";
import { guestName, guestRank } from "../../models/guestDetailsSql";
import { BadInput } from "./errors";
import { planCheckInEmail } from "./followups";
import { oncePerPerson, personKey, shortNames, tokenFor } from "./guest";
import { isRealEmail } from "./mail";

// The staff app and the daily clean-up cut this off again to find the file.
const STORAGE = "https://platformanchoragectp.s3.amazonaws.com/";
const addressOf = (photo: string) => STORAGE + photo;

type Guest = { booking_id: string; name: string; rank: string; email: string; document_url: string | null };
type Refused = { ok: false; reason: "gone" };
const GONE: Refused = { ok: false, reason: "gone" };

// Everybody whose stay is on, or begins in the next six hours. Locked in an order that never
// changes, so that people who finish at the same moment wait for each other and don't fail.
async function guestsIn(room: string, db: Pick<PoolClient, "query"> = pool, lock = false): Promise<Guest[]> {
  const { rows } = await db.query(
    `SELECT s.booking_id, coalesce(${guestName("s", "g")}, '') AS name, coalesce(${guestRank("s", "g")}, '') AS rank,
       coalesce(s.guest_email, '') AS email, s.document_url
     FROM bookings s LEFT JOIN guests g ON g.email = s.guest_email
     WHERE trim(s.room) = $1 AND s.checkout > now() AND s.checkin <= now() + interval '6 hours'
     ORDER BY ${lock ? "s.booking_id FOR UPDATE OF s" : "s.checkin, s.booking_id"}`,
    [room.trim()]
  );
  return rows;
}

const waitingIn = async (room: string) => oncePerPerson((await guestsIn(room)).filter((guest) => !guest.document_url));

// "ra•••@example.com"
function partlyHidden(email: string): string {
  const at = email.lastIndexOf("@");
  return `${email.slice(0, at > 2 ? 2 : 1)}•••${email.slice(at)}`;
}

export async function whoIsWaiting(room: string) {
  const guests = await waitingIn(room);
  const names = shortNames(guests);
  return {
    people: guests.map((guest, index) => ({
      id: personKey(guest),
      name: names[index],
      rank: guest.rank.trim(),
      email: isRealEmail(guest.email) ? partlyHidden(guest.email.trim()) : null,
    })),
  };
}

// Gives a photo its name in the storage. It is written down here before the file is saved, so
// that every file is found again when it has to be deleted.
export async function namePhoto(room: string, person: string, type: string): Promise<{ ok: true; name: string } | Refused> {
  const guest = (await waitingIn(room)).find((one) => personKey(one) === person);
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

export async function checkIn(room: string, { person, front, back, email, signIn }: CheckIn): Promise<{ ok: true; token?: string } | Refused> {
  const done = await withTransaction(async (db) => {
    const guest = (await guestsIn(room, db, true)).find((one) => personKey(one) === person);
    if (!guest) return null;

    const photos = back ? [front, back] : [front];
    const { rowCount } = await db.query("SELECT 1 FROM checkin_photos WHERE booking_id = $1 AND name = ANY($2)", [guest.booking_id, photos]);
    if (rowCount !== photos.length) throw new BadInput("The photos are missing.");

    // The same photos once more: the first answer got lost on the way to the phone.
    if (guest.document_url) return guest.document_url === addressOf(front) ? { guest, first: false } : null;
    if (!email && !isRealEmail(guest.email)) throw new BadInput("The email is missing.");

    await db.query(
      `UPDATE bookings SET document_url = $2, document_url_back = $3, guest_email = coalesce($4, guest_email), checkin = now()
       WHERE booking_id = $1`,
      [guest.booking_id, addressOf(front), back && addressOf(back), email]
    );
    if (email) await db.query(upsertGuestForCheckInQuery, [email, guest.email, guest.booking_id]);
    return { guest, first: true };
  });
  if (!done) return GONE;

  const { guest, first } = done;
  if (first) planCheckInEmail(guest.booking_id);
  tellStaffMealsChanged(); // the meal list says when somebody arrived
  return signIn ? { ok: true, token: tokenFor(guest) } : { ok: true };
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
