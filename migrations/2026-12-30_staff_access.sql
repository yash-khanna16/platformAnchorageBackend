-- Staff logins with permissions. It only adds things, so the version before it keeps working.
-- Safe to run more than once.
--
-- The first run needs the addresses the owners sign in with, with commas between them. Only they
-- get full access, and only here: in the app nobody can give it or take it away. The addresses are
-- typed into the release line and never written down here:
--
--   (echo "SET staff.owners = '<address>, <address>';"; cat migrations/2026-12-30_staff_access.sql) | sudo docker exec -i …
BEGIN;
SET LOCAL lock_timeout = '5s'; -- rather stop than make the live app wait

DO $$
DECLARE
  owners text[] := ARRAY(SELECT lower(trim(one)) FROM unnest(string_to_array(current_setting('staff.owners', true), ',')) AS one);
  known int;
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'admin' AND column_name = 'access'
  ) THEN
    RETURN; -- the first day has been, and people have changed things since
  END IF;

  IF EXISTS (SELECT 1 FROM admin GROUP BY lower(trim(email)) HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'two logins differ only in capital letters or spaces, so one of them could not sign in any more';
  END IF;
  SELECT count(*) INTO known FROM admin WHERE lower(trim(email)) = ANY (owners);
  IF known = 0 OR known < cardinality(owners) THEN
    RAISE EXCEPTION 'of the % addresses given for the owners, % have a login', cardinality(owners), known;
  END IF;

  -- access: 'full' for an owner, or a list of ticks (service/staff/access.ts).
  -- session: a new value signs somebody out everywhere. Logins from before have none.
  -- invited_at: since when a link waits to be used.
  ALTER TABLE admin
    ADD COLUMN access text[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS name text,
    ADD COLUMN IF NOT EXISTS session text,
    ADD COLUMN IF NOT EXISTS last_seen timestamptz,
    ADD COLUMN IF NOT EXISTS invited_at timestamptz;

  -- The first day: everybody keeps their pages, and whoever has a delete password may go on
  -- deleting. Reports holds Analytics, which only superadmins could open until now.
  -- role and delete_password stay as they are for the version before this one.
  UPDATE admin SET access = CASE
    WHEN lower(trim(email)) = ANY (owners) THEN '{full}'::text[]
    ELSE '{bookings,meals,transport,orders,menu}'::text[]
      || CASE WHEN role = 'superadmin' THEN '{reports}'::text[] ELSE '{}'::text[] END
      || CASE WHEN coalesce(delete_password, '') = '' THEN '{}'::text[] ELSE '{delete}'::text[] END
  END;
  UPDATE admin SET last_seen = log.time
  FROM (SELECT author, max(time) AS time FROM audit_logs GROUP BY author) log
  WHERE log.author = admin.email;
END $$;

-- Links to choose a password. Only a fingerprint of the link is kept.
CREATE TABLE IF NOT EXISTS staff_links (
  hash text PRIMARY KEY,
  email text NOT NULL,
  ends_at timestamptz NOT NULL
);

COMMIT;
