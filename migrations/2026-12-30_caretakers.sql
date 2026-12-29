-- Caretakers, who open today's meal list with a personal link. It only adds a table, so the
-- version before it keeps working. Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '5s'; -- rather stop than make the live app wait

CREATE TABLE IF NOT EXISTS caretakers (
  id text PRIMARY KEY,
  name text NOT NULL,
  link_hash text NOT NULL UNIQUE, -- only a fingerprint of the link is kept
  linked_at timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz -- empty until somebody opens the link
);

COMMIT;
