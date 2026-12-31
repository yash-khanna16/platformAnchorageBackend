// Who gets a message: what the conditions on the page Messages mean.
import { letters } from "../companynames";
import { Arrival, arrivesAt } from "./arrivals";
import type { Condition } from "./originals";
import { nightsOf } from "./write";

const timeInIndia = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
function isBetween(time: string, value: string): boolean {
  const [from, to] = value.split("-");
  return from <= to ? time >= from && time < to : time >= from || time < to; // from 10 pm to 6 am
}

export const fits = (who: Condition[], guest: Arrival, ride: number) =>
  who.every(({ what, is, value }) => {
    if (what === "car") return Boolean(guest.trip) === (is === "yes");
    if (what === "driver") return Boolean(guest.trip?.driver) === (is === "yes");
    if (what === "checkin") return Boolean(guest.front) === (is === "yes");
    if (what === "company") return (letters(guest.company) === letters(value)) === (is === "is");
    if (what === "arrives") return isBetween(timeInIndia(arrivesAt(guest, ride)), value) === (is === "between");
    if (what === "nights") return is === "min" ? nightsOf(guest) >= Number(value) : nightsOf(guest) <= Number(value);
    if (what === "room") return value.toUpperCase().split(/[\s,;]+/).includes(guest.room.toUpperCase()) === (is === "is");
    return false;
  });
