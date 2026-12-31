-- The facts about this guesthouse for its website and the emails about bookings, and what the
-- website sells. Another guesthouse with this software gets its own version of this file.
-- The short name and the year it began are in the setting "brand", see 2026-12-30_companies.sql.
-- Safe to run more than once: what is already there stays.
BEGIN;
INSERT INTO settings (key, value) VALUES ('house', '{
  "name": "Captain Vishal Khanna’s Anchorage",
  "sender": "CVKA Delhi",
  "phone": "+91 8287340468",
  "address": "A-21 Shanti Kunj Extension, Church Road, Vasant Kunj, New Delhi 110070",
  "website": "https://platformanchorage.com",
  "times": { "checkIn": "12:00", "checkOut": "11:00", "nightEnds": "08:00" },
  "types": [
    { "id": "basic", "name": "Basic", "facts": "Double bed or two single beds, balcony", "takes": 2, "beds": 2, "photos": ["basic-1", "basic-2", "basic-3"] },
    { "id": "standard", "name": "Standard", "facts": "Double bed, seating", "takes": 4, "beds": 2, "photos": ["standard-1", "standard-3", "bathroom-2", "standard-2"] },
    { "id": "deluxe", "name": "Deluxe", "facts": "Double bed, 400 sq ft", "takes": 4, "beds": 2, "photos": ["deluxe-1", "deluxe-4", "deluxe-2", "deluxe-3", "bathroom-1"] }
  ],
  "taxes": [{ "upTo": 7500, "percent": 5 }, { "percent": 18 }],
  "limits": { "rooms": 3, "nights": 30, "daysAhead": 180, "openBookings": 2 },
  "site": {
    "title": "CVK Anchorage, premium rooms in Vasant Kunj, Delhi",
    "headline": "Drop anchor in Delhi.",
    "line": "Premium rooms in Vasant Kunj, 10 km from the airport.",
    "about": "Premium rooms in Vasant Kunj, 10 km from Delhi airport. Book online, pay when you arrive.",
    "cover": { "photo": "deluxe-4", "alt": "A Deluxe room with trees outside the window" },
    "has": [
      ["shower", "Own bathroom"],
      ["air", "Air conditioning"],
      ["wifi", "Free Wi-Fi"],
      ["bell", "Desk open 24 hours"],
      ["power", "Power backup"],
      ["parking", "Parking"]
    ],
    "meals": {
      "title": "Meals from our own kitchen",
      "photo": "food",
      "alt": "A meal from our kitchen: curries, dal, rice, rotis, curd and salad",
      "times": [["Breakfast", "7 to 10 am"], ["Lunch", "1 to 3 pm"], ["Dinner", "7 to 10 pm"]]
    },
    "where": {
      "photo": "standard-3",
      "alt": "Trees beside a balcony",
      "near": [["Airport Terminal 3", "10 km"], ["Airport Terminal 2", "11 km"]],
      "map": "https://www.google.com/maps/search/?api=1&query=Captain+Vishal+Khanna%27s+Anchorage%2C+A-21+Shanti+Kunj+Extension%2C+Church+Road%2C+Vasant+Kunj%2C+New+Delhi+110070"
    },
    "companies": { "photo": "dining", "alt": "The dining hall" },
    "numbers": [["Stays in 2026", "5,000+"], ["Companies", "30+"]],
    "rules": [
      "Check-in from {checkIn}, check-out until {checkOut}.",
      "Every guest shows a photo ID: Aadhaar, passport or driving licence.",
      "The guest who books is at least 18.",
      "Unmarried couples are welcome.",
      "No alcohol and no pets. Smoking only outdoors."
    ],
    "software": true
  }
}') ON CONFLICT (key) DO NOTHING;

-- Which rooms, and what a night costs before GST for one guest, two guests and so on. Staff change
-- it on the page "Website" in the portal. The website takes no bookings until they switch it on there.
INSERT INTO settings (key, value) VALUES ('website', '{
  "open": false,
  "types": {
    "basic": {
      "rooms": ["403", "503", "603", "703"],
      "prices": { "room": [2400, 2800], "breakfast": [2500, 3000] }
    },
    "standard": {
      "rooms": ["401", "402", "501", "502", "601", "602", "701", "702"],
      "prices": { "room": [2900, 3500, 4100, 4700], "breakfast": [3000, 3700, 4400, 5100] }
    },
    "deluxe": {
      "rooms": ["106", "107", "108", "109", "110", "111", "112", "114", "301", "302", "303", "404", "504", "604", "704"],
      "prices": { "room": [3900, 4800, 5700, 6600], "breakfast": [4000, 5000, 6000, 7000] }
    }
  },
  "other": [],
  "closed": []
}') ON CONFLICT (key) DO NOTHING;
COMMIT;
