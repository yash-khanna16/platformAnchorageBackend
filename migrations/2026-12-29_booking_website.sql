-- Bookings from the website. It only adds tables, so the version before it keeps working.
-- Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- What a guest booked. The rooms themselves are ordinary rows in "bookings".
CREATE TABLE IF NOT EXISTS website_bookings (
  id uuid PRIMARY KEY, -- made by the guest's browser, so that sending twice can't book twice
  code text NOT NULL UNIQUE, -- what the guest and the desk say on the phone
  key text NOT NULL, -- opens the booking from the link in the email
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  cancelled_by text CHECK (cancelled_by IN ('guest', 'desk')),
  cancelled_at timestamptz,
  type text NOT NULL,
  plan text NOT NULL,
  guests integer NOT NULL,
  name text NOT NULL,
  phone text NOT NULL,
  email text NOT NULL,
  arrival text,
  company text, -- for a GST invoice
  gstin text,
  prices jsonb NOT NULL, -- as agreed: one room, night by night, before GST
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS website_bookings_phone ON website_bookings (phone);

-- Which rows in "bookings" (and later in "logs") belong to it, and for which days the guest pays.
CREATE TABLE IF NOT EXISTS website_rooms (
  booking_id varchar PRIMARY KEY,
  website_id uuid NOT NULL REFERENCES website_bookings (id),
  nr integer NOT NULL,
  room varchar NOT NULL,
  check_in date NOT NULL,
  check_out date NOT NULL,
  removed boolean NOT NULL DEFAULT false -- the desk deleted this room, the others are left
);
CREATE INDEX IF NOT EXISTS website_rooms_website_id ON website_rooms (website_id);

-- Companies that ask for rooms, and guesthouses that ask for a demo of the software.
CREATE TABLE IF NOT EXISTS website_requests (
  id uuid PRIMARY KEY,
  topic text NOT NULL CHECK (topic IN ('company', 'software')),
  name text NOT NULL,
  company text NOT NULL,
  phone text NOT NULL,
  rooms integer,
  message text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Emails about both. sent_at stays empty until the mail server has taken it.
CREATE TABLE IF NOT EXISTS website_emails (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  about uuid NOT NULL,
  kind text NOT NULL,
  tries integer NOT NULL DEFAULT 0,
  due_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS website_emails_waiting ON website_emails (due_at) WHERE sent_at IS NULL;

COMMIT;
