import { letters } from "./companynames";

// A booking as chartBookings reads it. It takes up the days from `first` to `last`.
export type Stay = {
  booking_id: string;
  guest: string | null;
  guest_email: string | null;
  company: string | null;
  room: string | null;
  checkin: Date;
  checkout: Date;
  changed_room: boolean;
  first: number;
  last: number;
  last_counts: number;
};

const DAY = 24 * 60 * 60 * 1000;

// Every guest once, from the day they came to the day they left. `bookings` are in the order they end.
export function joinStays(bookings: Stay[]): Stay[] {
  const guests = new Map<string, Stay[]>();
  for (const booking of bookings) {
    const name = letters(booking.guest ?? "") || booking.guest_email || booking.booking_id;
    const guest = `${name}\n${letters(booking.company ?? "")}`;
    guests.set(guest, [...(guests.get(guest) ?? []), { ...booking }]);
  }
  return [...guests.values()].flatMap((stays) => {
    for (const stay of [...stays]) {
      const later = stays.filter((other) => other !== stay && other.checkout >= stay.checkout);
      // The same guest in the same room at the same time: that booking was entered twice.
      const twice = later.find((other) => other.room === stay.room && other.checkin < stay.checkout);
      const next = twice ?? (stay.changed_room ? movedTo(later, stay.checkout) : undefined);
      if (!next) continue;
      next.first = Math.min(next.first, stay.first);
      if (stay.checkin < next.checkin) next.checkin = stay.checkin;
      stays.splice(stays.indexOf(stay), 1);
    }
    return stays;
  });
}

// The booking a guest changed to begins at that moment. Staff can still correct its check-in, for
// example to the day the guest arrived. So take the one the guest is in at that moment, the last to
// begin if there are more, and otherwise the first one after it, no more than a day later.
function movedTo(bookings: Stay[], moment: Date): Stay | undefined {
  const byCheckin = [...bookings].sort((a, b) => a.checkin.getTime() - b.checkin.getTime());
  const begun = byCheckin.filter(({ checkin }) => checkin <= moment);
  return begun.pop() ?? byCheckin.find(({ checkin }) => checkin.getTime() < moment.getTime() + DAY);
}

// The days of a chart with `days` days that a stay takes up, and how much of each: half or whole.
// Coming and going on the same day counts as one.
export function daysOf({ first, last, last_counts }: Pick<Stay, "first" | "last" | "last_counts">, days: number) {
  const taken: { day: number; counts: number }[] = [];
  for (let day = Math.max(first, 0); day <= Math.min(last, days - 1); day++) {
    const counts = day < last || first === last ? 1 : last_counts;
    if (counts) taken.push({ day, counts });
  }
  return taken;
}
