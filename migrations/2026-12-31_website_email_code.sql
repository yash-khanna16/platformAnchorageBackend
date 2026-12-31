-- Guests confirm their email with a code before they book on the website. This remembers the bookings
-- where our own emails didn't work, so that nobody could check it.
-- It only adds, so the version before it keeps working. Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE website_bookings ADD COLUMN IF NOT EXISTS unchecked boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS website_bookings_email ON website_bookings (email);

COMMIT;
