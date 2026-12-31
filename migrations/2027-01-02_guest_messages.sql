-- Messages to guests, and check-in on the way to us. It only adds tables, so the version before it
-- keeps working. Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '5s'; -- rather stop than make the live app wait

-- How far a guest is. The check-in time of a booking is the planned arrival until the guest stands at
-- the front desk, and the nights are counted from it. So a check-in on the way is written down here.
CREATE TABLE IF NOT EXISTS arrivals (
  booking_id varchar PRIMARY KEY,
  booked_at timestamptz, -- when the front desk made the booking
  checked_in_at timestamptz, -- the photos of the ID are here
  photo_refused_at timestamptz, -- they could not be read, and the guest was asked for new ones
  arrived_at timestamptz -- empty while the guest is still on the way
);

-- What staff changed on the page Messages. The messages themselves come with the software, see
-- service/messages/originals.ts. Those that staff wrote stand only here, their kind begins with own_.
DO $$
BEGIN
  IF to_regclass('public.message_texts') IS NULL THEN
    CREATE TABLE message_texts (
      kind text PRIMARY KEY,
      is_on boolean NOT NULL DEFAULT true,
      data jsonb, -- empty: as it comes with the software
      live jsonb, -- the last one that WhatsApp approved. It goes out until the new one is approved too
      created_at timestamptz NOT NULL DEFAULT now(),
      modified_at timestamptz NOT NULL DEFAULT now()
    );
    -- One of the guesthouse's own to start with. Staff change or delete it like any other.
    INSERT INTO message_texts (kind, data) VALUES ('own_checkout', jsonb_build_object(
      'name', 'Check-out reminder', 'at', 'before_checkout', 'n', 1, 'unit', 'days', 'clock', '20:00', 'by_itself', true,
      'who', '[]'::jsonb, 'subject', '',
      'text', E'Good {time of day}, {name}\n\nYour check-out is on {check-out day} at {check-out time}.\n\nIf you need a car to the airport, kindly use the button below.\n\nRegards,\nTeam Anchorage',
      'button', '{"opens": "services", "words": "Book a car", "link": ""}'::jsonb
    ));
  END IF;
END $$;

-- Every way a text can read is approved by WhatsApp under a name of its own, see approval.ts.
CREATE TABLE IF NOT EXISTS message_approvals (
  name text PRIMARY KEY,
  state text NOT NULL, -- waiting, approved or refused
  reason text,
  at timestamptz NOT NULL DEFAULT now()
);

-- Which message a guest got. The newest of each kind, without its text: that is in WhatsApp.
CREATE TABLE IF NOT EXISTS messages (
  booking_id varchar NOT NULL,
  kind text NOT NULL,
  -- by_hand, skipped, sending, sent, delivered, read, failed, no_whatsapp or by_email.
  -- For a photo from the chat asked, refused, saved or failed.
  state text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  details text, -- what makes it due again when it changes: the email ID, the check-out time. Or the photos
  car jsonb, -- what it said about the car, to notice when that changes
  wa_id text, -- WhatsApp's own name for it, to hear when it was read
  PRIMARY KEY (booking_id, kind)
);
CREATE INDEX IF NOT EXISTS messages_wa_id ON messages (wa_id);

-- What the software has to know about a chat before it writes there. Only guests' numbers.
CREATE TABLE IF NOT EXISTS chats (
  phone text PRIMARY KEY, -- only digits, with the country in front
  quiet_until timestamptz, -- the front desk wrote there itself
  off_until timestamptz, -- the front desk does this chat, until the guest leaves
  stopped boolean NOT NULL DEFAULT false -- the guest wrote STOP
);

-- Which trip brings a guest is asked for everybody who is coming.
CREATE INDEX IF NOT EXISTS passengers_booking_id ON passengers (booking_id);

COMMIT;
