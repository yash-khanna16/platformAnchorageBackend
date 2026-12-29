-- The name of the house, since when it exists, and the companies whose people stay here. The login
-- page of the staff app shows them. It only adds, so the version before it keeps working.
-- The companies are not in this file, because this code is public. Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '5s'; -- rather stop than make the live app wait

CREATE TABLE IF NOT EXISTS companies (
  id text PRIMARY KEY,
  name text NOT NULL,
  logo bytea, -- without one the name is shown
  logo_type text CHECK (logo_type IN ('image/png', 'image/webp', 'image/jpeg')),
  logo_width integer,
  logo_height integer,
  position integer NOT NULL DEFAULT 0,
  shown boolean NOT NULL DEFAULT true,
  changed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (logo IS NULL OR (logo_type IS NOT NULL AND logo_width > 0 AND logo_height > 0))
);

INSERT INTO settings (key, value) VALUES ('brand', '{ "name": "CVK Anchorage", "since": 2019 }') ON CONFLICT (key) DO NOTHING;
COMMIT;
