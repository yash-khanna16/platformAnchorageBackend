-- The daily meal list. It only adds things, so the version before it keeps working.
-- Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '5s'; -- rather stop than make the live app wait

-- Which meals of the day somebody decided: breakfast, lunch, dinner. A zero in the counts can mean
-- "doesn't eat" or "nobody looked at it yet", and only the second one gets a suggestion.
-- What was saved before this script is taken as decided, so the first suggestions come from it.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'meals' AND column_name = 'decided'
  ) THEN
    ALTER TABLE meals ADD COLUMN decided text[] NOT NULL DEFAULT '{}';
    UPDATE meals SET decided = '{breakfast,lunch,dinner}' WHERE date < CURRENT_DATE AND date >= CURRENT_DATE - 15;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS meals_date ON meals (date);

-- Who came to a meal, and when. The plates without a name have "extra" in place of the booking.
CREATE TABLE IF NOT EXISTS meal_marks (
  day date NOT NULL,
  meal text NOT NULL,
  booking_id varchar NOT NULL,
  came_at timestamptz, -- empty after the tick was taken away
  changed_at timestamptz NOT NULL, -- the last tap: an older one that arrives late changes nothing
  marked_by text NOT NULL, -- "guest", or who ticked it
  phone text, -- the guest's phone, a random key
  PRIMARY KEY (day, meal, booking_id)
);

-- Plates without a name: visitors.
CREATE TABLE IF NOT EXISTS meal_extras (
  day date NOT NULL,
  meal text NOT NULL,
  veg integer NOT NULL,
  nonveg integer NOT NULL,
  PRIMARY KEY (day, meal)
);

-- "Kitchen informed", with the plates as they were told, to see what changed since.
CREATE TABLE IF NOT EXISTS meal_told (
  day date NOT NULL,
  meal text NOT NULL,
  told_at timestamptz NOT NULL,
  told_by text NOT NULL,
  plates jsonb NOT NULL, -- { booking_id: { who, veg, nonveg } }
  PRIMARY KEY (day, meal)
);

-- A guest at the buffet who is not on the list asks the front desk.
CREATE TABLE IF NOT EXISTS meal_requests (
  id text PRIMARY KEY,
  booking_id varchar NOT NULL,
  day date NOT NULL,
  meal text NOT NULL,
  kind text NOT NULL, -- veg or nonveg
  phone text NOT NULL,
  asked_at timestamptz NOT NULL,
  answer text, -- added, refused or cancelled
  answered_at timestamptz,
  answered_by text
);
CREATE INDEX IF NOT EXISTS meal_requests_day ON meal_requests (day, meal);

COMMIT;
