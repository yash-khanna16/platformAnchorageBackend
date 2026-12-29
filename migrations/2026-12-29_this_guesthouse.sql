-- The facts about this guesthouse for its website and the emails about bookings. Another guesthouse
-- with this software gets its own version of this file.
-- Safe to run more than once: what is already there stays.
INSERT INTO settings (key, value) VALUES ('house', '{
  "name": "Captain Vishal Khanna’s Anchorage",
  "sender": "CVKA Delhi",
  "phone": "+91 8287340468",
  "address": "A-21 Shanti Kunj Extension, Church Road, Vasant Kunj, New Delhi 110070",
  "website": "https://platformanchorage.com",
  "logo": "https://drive.usercontent.google.com/download?id=10uMrHQslBy2zOrWxaQ03nAvSbwTQZiQZ",
  "times": { "checkIn": "12:00", "checkOut": "11:00", "nightEnds": "08:00" },
  "types": [
    { "id": "basic", "name": "Basic", "facts": "Double bed, balcony", "takes": 2, "photos": ["basic-1", "basic-2", "basic-3"] },
    { "id": "standard", "name": "Standard", "facts": "Double bed, seating", "takes": 2, "photos": ["standard-1", "standard-3", "bathroom-2", "standard-2"] },
    { "id": "deluxe", "name": "Deluxe", "facts": "Double and single bed, 400 sq ft", "takes": 3, "photos": ["deluxe-1", "deluxe-2", "deluxe-3", "bathroom-1"] }
  ],
  "taxes": [{ "upTo": 7500, "percent": 5 }, { "percent": 18 }],
  "limits": { "rooms": 3, "nights": 30, "daysAhead": 180, "openBookings": 2 },
  "site": {
    "title": "Captain Vishal Khanna’s Anchorage, guest house in Vasant Kunj, Delhi",
    "headline": "Drop anchor in Delhi.",
    "line": "A guest house in Vasant Kunj, 10 km from the airport.",
    "about": "Guest house in Vasant Kunj, 10 km from Delhi airport. Book online, pay when you arrive.",
    "cover": { "photo": "terrace", "alt": "The roof terrace at dusk" },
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
    "rules": [
      "Check-in from {checkIn}, check-out until {checkOut}.",
      "Every guest shows a photo ID: Aadhaar, passport or driving licence.",
      "The guest who books is at least 18.",
      "No alcohol and no pets. Smoking only outdoors."
    ],
    "software": true
  }
}') ON CONFLICT (key) DO NOTHING;
