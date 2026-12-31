-- Messages to guests, and check-in on the way to us. It only adds tables, so the version before it
-- keeps working. Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '5s'; -- rather stop than make the live app wait

-- How far a guest is. The check-in time of a booking is the planned arrival until the guest stands at
-- the front desk, and the nights are counted from it. So a check-in on the way is written down here.
CREATE TABLE IF NOT EXISTS arrivals (
  booking_id varchar PRIMARY KEY,
  checked_in_at timestamptz NOT NULL DEFAULT now(), -- the photos of the ID are here
  arrived_at timestamptz -- empty while the guest is still on the way
);

-- Which message a guest got. The newest of each kind, without its text: that is in WhatsApp.
CREATE TABLE IF NOT EXISTS messages (
  booking_id varchar NOT NULL,
  -- One of the texts in service/messages/texts.ts, or what followed from an answer: thanks (for the
  -- email ID), confirmation (the email about the booking), photo (one that came in the chat).
  kind text NOT NULL,
  -- by_hand, skipped, sending, sent, delivered, read, failed, no_whatsapp or by_email.
  -- For a photo asked, refused, saved or failed.
  state text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  -- What it said about the car, to notice when that changes. Or the address, or the photos.
  details text,
  wa_id text, -- WhatsApp's own name for it, to hear when it was read
  PRIMARY KEY (booking_id, kind)
);
CREATE INDEX IF NOT EXISTS messages_wa_id ON messages (wa_id);

-- What the software has to know about a chat before it writes there. Only guests' numbers.
CREATE TABLE IF NOT EXISTS chats (
  phone text PRIMARY KEY, -- only digits, with the country in front
  quiet_until timestamptz, -- the front desk is writing there itself
  stopped boolean NOT NULL DEFAULT false -- the guest wrote STOP
);

-- Which trip brings a guest is asked for everybody who is coming.
CREATE INDEX IF NOT EXISTS passengers_booking_id ON passengers (booking_id);

COMMIT;
