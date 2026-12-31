// The messages to guests as they come with the software, and everything they are put together from.
//
// Staff change them on the page Messages. What they save stands in the table message_texts and counts
// instead (see texts.ts). That page gets its lists from here too, so a new moment, fill-in or condition
// is one entry here, and what it means stands in plan.ts or write.ts.

type About = {
  words: string;
  group: "before" | "here" | "writes"; // where it stands on the page
  timed?: true; // some time before or after it, not at the moment itself
  car?: true; // only for guests who come by hotel car
  here?: true; // the guest is here. Before that a message can't name the room, because it can still change
  email?: true; // goes out as an email
  answer?: true; // stands in a chat that the guest began
  alone?: true; // only for the message that comes with the software
  by_hand?: true; // never by itself: maybe the front desk only enters the trip anew
  stays?: true; // and that message can't move to another moment
};

export const MOMENTS = {
  booked: { words: "When a room is booked", group: "before" },
  email_known: { words: "When the email ID is known", group: "before", email: true, alone: true, stays: true },
  before_pickup: { words: "before the pick-up", group: "before", timed: true, car: true },
  after_pickup: { words: "after the pick-up", group: "before", timed: true, car: true },
  car_changed: { words: "When driver, car or time change", group: "before", car: true, stays: true },
  car_removed: { words: "When the pick-up is cancelled", group: "before", car: true, stays: true, by_hand: true },
  before_arrival: { words: "before the arrival", group: "before", timed: true },
  new_photo: { words: "When you ask for a new ID photo", group: "before", alone: true, stays: true },
  arrived: { words: "When you tap Arrived", group: "here", here: true },
  after_arrival: { words: "after Arrived", group: "here", timed: true, here: true },
  before_checkout: { words: "before the check-out", group: "here", timed: true, here: true },
  after_checkout: { words: "after the check-out", group: "here", timed: true, here: true },
  email_sent: { words: "When a guest sends an email ID", group: "writes", answer: true, alone: true, stays: true },
  photo_sent: { words: "When a guest sends a photo", group: "writes", answer: true, alone: true, stays: true },
} satisfies Record<string, About>;
export type Moment = keyof typeof MOMENTS;
export const about = (at: Moment): About => MOMENTS[at];

// In a text they stand in braces: {name}. A line whose fill-in is not known is left out.
export const FILL_INS = {
  name: "Name",
  "time of day": "Morning, afternoon or evening",
  "arrival day": "Arrival, day",
  "arrival time": "Arrival, time",
  "check-out day": "Check-out, day",
  "check-out time": "Check-out, time",
  nights: "Nights",
  company: "Company",
  driver: "Driver and number",
  car: "Car",
  "pick-up": "Pick-up, place and time",
  room: "Room, only after Arrived",
  house: "Our name",
  number: "Our number",
  address: "Our address",
  "email ID": "Email ID",
};
export type FillIn = keyof typeof FILL_INS;

// In braces at the beginning of a line: only some guests get this line.
export const LINES = {
  "only without email ID": "Without an email ID",
  "only before check-in": "Not checked in yet",
  "only with a hotel car": "With a hotel car",
  "only without a hotel car": "No hotel car entered",
};
export type Line = keyof typeof LINES;

// Who gets a message. An answer has its words in the form and those in the list, and `value` says what
// is typed after them.
export const CONDITIONS = {
  car: { words: "Hotel car", answers: { yes: ["is entered", "With a hotel car"], no: ["is not entered", "No hotel car entered"] } },
  driver: { words: "Driver", answers: { no: ["is not entered", "No driver entered yet"], yes: ["is entered", "Driver is entered"] } },
  company: { words: "Company", value: "text", answers: { is: ["is", "{}"], not: ["is not", "Not {}"] } },
  checkin: { words: "Check-in", answers: { no: ["not done yet", "Not checked in yet"], yes: ["is done", "Checked in"] } },
  arrives: { words: "Arrives", value: "times", answers: { between: ["between", "Arrives {}"], not: ["not between", "Arrives not {}"] } },
  nights: { words: "Nights", value: "number", answers: { min: ["at least", "From {} nights"], max: ["at most", "Up to {} nights"] } },
  room: { words: "Room", value: "rooms", answers: { is: ["is one of", "Rooms {}"], not: ["is none of", "Not rooms {}"] } },
} satisfies Record<string, { words: string; value?: "text" | "times" | "number" | "rooms"; answers: Record<string, [string, string]> }>;
export type What = keyof typeof CONDITIONS;

// What the button under a text opens, and what stands on it when nobody writes something else. `to` is
// the page behind the guest's personal link.
export const OPENS = {
  checkin: { words: "Check in", button: "Check in", to: "" },
  stay: { words: "Their stay in the app", button: "Open my stay", to: "" },
  menu: { words: "Food menu", button: "See the menu", to: "menu" },
  services: { words: "Services", button: "Open services", to: "services" },
  feedback: { words: "Rate the stay", button: "Rate your stay", to: "feedback" },
  map: { words: "Way to us on the map", button: "Open the map" },
  page: { words: "Another page", button: "Open the page" },
} satisfies Record<string, { words: string; button: string; to?: string }>;
export type Opens = keyof typeof OPENS;

export type Condition = { what: What; is: string; value: string };
export type Button = { opens: Opens; words: string; link: string }; // a link only for another page
export type Unit = "minutes" | "hours" | "days";
export type Text = {
  name: string; // only staff see it
  at: Moment;
  n: number; // so long before or after the moment, when it is one with a time
  unit: Unit;
  clock: string; // for days, at what time
  by_itself: boolean; // or with a tap on Send
  who: Condition[]; // every one has to fit
  subject: string; // of an email
  text: string;
  button: Button | null;
};

const HELLO = "Good {time of day}, {name}\n\n";
const REGARDS = "\n\nRegards,\nTeam Anchorage";
const CAR = "*Driver:* {driver}\n*Car:* {car}\n*Pick-up:* {pick-up}";

const message = (given: Pick<Text, "name" | "at" | "text"> & Partial<Text>): Text => ({
  n: 1,
  unit: "hours",
  clock: "18:00",
  by_itself: true,
  who: [],
  subject: "",
  button: null,
  ...given,
});

// What a message of their own begins with.
export const NEW = message({ name: "", at: "before_arrival", unit: "days", text: HELLO + REGARDS });

// The welcome is the front desk's own text, so the front desk decides when it goes out.
export const ORIGINALS: Record<string, Text> = {
  welcome: message({
    name: "Welcome",
    at: "booked",
    by_itself: false,
    text:
      HELLO +
      "Greetings from {house}.\n\n" +
      "We will be coordinating your accommodation and transportation during your stay in Delhi from {arrival day} to {check-out day}.\n\n" +
      "For any assistance, please contact us on {number} (24/7).\n\n" +
      "{only without email ID} *Kindly share your email ID for booking confirmation.*\n\n" +
      "Driver details for your airport pick-up will be shared closer to your arrival." +
      REGARDS,
  }),
  confirmation: message({
    name: "Booking confirmation",
    at: "email_known",
    subject: "Your booking at Anchorage, Delhi",
    text:
      "Dear {name},\n\nYour booking at {house} is confirmed.\n\n" +
      "*Check-in:* {arrival day}, {arrival time}\n*Check-out:* {check-out day}, {check-out time}\n" +
      "{only with a hotel car} *Pick-up:* By our car. The driver's details follow closer to your arrival.\n*Address:* {address}\n\n" +
      "For any assistance, please contact us on {number} (24/7)." +
      REGARDS,
  }),
  driver: message({
    name: "Driver details",
    at: "before_pickup",
    text: `${HELLO}Here are the details of your pick-up.\n\n${CAR}\n\n{only before check-in} You can check in on the way and save time at the front desk.${REGARDS}`,
    button: { opens: "checkin", words: "Check in", link: "" },
  }),
  change: message({
    name: "Another driver or car",
    at: "car_changed",
    by_itself: false,
    text: `${HELLO}There is a change to your pick-up. These are the new details.\n\n${CAR}${REGARDS}`,
    button: { opens: "checkin", words: "Check in", link: "" },
  }),
  cancelled: message({
    name: "Pick-up cancelled",
    at: "car_removed",
    by_itself: false,
    text: `${HELLO}Your pick-up from {pick-up}, is cancelled.\n\nFor any assistance, please contact us on {number} (24/7).${REGARDS}`,
  }),
  // It says nothing about a car: maybe the front desk only hasn't entered it yet, and the driver's details follow.
  checkin: message({
    name: "Check-in link",
    at: "before_arrival",
    n: 2,
    who: [
      { what: "driver", is: "no", value: "" },
      { what: "checkin", is: "no", value: "" },
    ],
    text: `${HELLO}We look forward to welcoming you to Anchorage today.\n\nYou can check in from your phone now and save time at the front desk.${REGARDS}`,
    button: { opens: "checkin", words: "Check in", link: "" },
  }),
  new_photo: message({
    name: "New ID photo",
    at: "new_photo",
    text: `${HELLO}One photo from your check-in is hard to read. Kindly take it once more.${REGARDS}`,
    button: { opens: "checkin", words: "Take it again", link: "" },
  }),
  room: message({
    name: "Room and services",
    at: "arrived",
    text:
      "Welcome to Anchorage, {name}\n\nYour room is *{room}*.\n\n" +
      "If you need anything during your stay, such as food, towels or a car, kindly use the button below. Your request goes straight to our team." +
      REGARDS,
    button: { opens: "stay", words: "Open my stay", link: "" },
  }),
  thanks: message({
    name: "Email ID received",
    at: "email_sent",
    text: "Thank you, {name}. Your booking confirmation is on its way to {email ID}.\n\nIf this is not right, kindly send us the correct email ID.",
  }),
  photo: message({
    name: "Photo received",
    at: "photo_sent",
    text: "Thank you, {name}. Is this photo for your check-in?",
  }),
};
