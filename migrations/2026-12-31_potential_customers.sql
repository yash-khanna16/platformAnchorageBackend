-- Who may become a customer: guests who agreed to offers, companies that asked for a rate and guest houses that
-- asked for a demo. And a pick-up that is booked together with the room.
-- It only adds things and asks for less, so the version before it keeps working. Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE website_bookings
  ADD COLUMN IF NOT EXISTS pick_up jsonb, -- a car that fetches them: from where, what it costs with GST, and what comes on top
  ADD COLUMN IF NOT EXISTS source jsonb, -- where they found us, see service/website/source.ts
  -- The box "Send me offers": it was ticked and they left it so, they ticked it themselves, or they took the tick
  -- away. Empty: there was no box, or it was empty and stayed empty.
  ADD COLUMN IF NOT EXISTS offers text CHECK (offers IN ('left', 'yes', 'no')),
  ADD COLUMN IF NOT EXISTS offers_text text; -- the words beside the box

-- Who wants no offers any more, whatever their bookings say. Ticking the box again later counts again.
CREATE TABLE IF NOT EXISTS website_offers_stopped (
  email text PRIMARY KEY, -- in small letters
  stopped_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE website_requests
  ADD COLUMN IF NOT EXISTS source jsonb,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS by_desk boolean NOT NULL DEFAULT false, -- somebody who called or wrote, typed in by the desk
  ADD COLUMN IF NOT EXISTS found text, -- where they found us, as the desk typed it
  ADD COLUMN IF NOT EXISTS state text NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'called', 'offered', 'won', 'lost')),
  ADD COLUMN IF NOT EXISTS reason text, -- why it is lost
  ADD COLUMN IF NOT EXISTS removed_at timestamptz, -- off the list
  ALTER COLUMN company DROP NOT NULL,
  ALTER COLUMN phone DROP NOT NULL;

COMMIT;
