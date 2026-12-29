-- Every ID photo a guest sends at check-in, so that each one can be deleted 15 days after the
-- stay, also when the guest replaced it or never finished checking in.
-- It only adds a table, so the version before it keeps working. Safe to run more than once.
CREATE TABLE IF NOT EXISTS checkin_photos (
  name text PRIMARY KEY, -- the file in the storage
  booking_id varchar NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
