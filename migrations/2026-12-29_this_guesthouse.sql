-- The facts about this guesthouse for its website and the emails about bookings. Another guesthouse
-- with this software gets its own version of this file.
-- Safe to run more than once: what is already there stays.
INSERT INTO settings (key, value) VALUES ('house', '{
  "name": "Captain Vishal Khanna''s Anchorage",
  "sender": "CVKA Delhi",
  "phone": "+91 8287340468",
  "address": "A-21 Shanti Kunj Extension, Church Road, Vasant Kunj, New Delhi 110070",
  "website": "https://platformanchorage.com",
  "logo": "https://drive.usercontent.google.com/download?id=10uMrHQslBy2zOrWxaQ03nAvSbwTQZiQZ",
  "times": { "checkIn": "12:00", "checkOut": "11:00", "nightEnds": "08:00" },
  "types": [
    { "id": "basic", "name": "Basic", "facts": "Double bed, balcony", "takes": 2, "photos": [] },
    { "id": "standard", "name": "Standard", "facts": "Double bed, seating", "takes": 2, "photos": [] },
    { "id": "deluxe", "name": "Deluxe", "facts": "Double and single bed, 400 sq ft", "takes": 3, "photos": [] }
  ],
  "taxes": [{ "upTo": 7500, "percent": 5 }, { "percent": 18 }],
  "limits": { "rooms": 3, "nights": 30, "daysAhead": 180, "openBookings": 2 }
}') ON CONFLICT (key) DO NOTHING;
