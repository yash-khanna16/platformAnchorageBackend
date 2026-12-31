-- What guests can ask the front desk for: towels, a cleaning, a car. It only adds things, so the
-- version before it keeps working. Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '5s'; -- rather stop than make the live app wait

-- What the guest is asked. For a dish it is empty, and a service without it only asks for a note. The first ones
-- are set here once; after that staff decide on the Manage Items page, so nothing they changed comes back.
DO $$
DECLARE
  essentials varchar := (SELECT category_id FROM category WHERE lower(trim(category)) = 'essentials' LIMIT 1);
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'items' AND column_name = 'service'
  ) THEN
    ALTER TABLE items ADD COLUMN service jsonb;
    IF essentials IS NULL THEN
      essentials := gen_random_uuid()::text;
      INSERT INTO category (category_id, category, sequence) SELECT essentials, 'essentials', COALESCE(max(sequence), 0) + 1 FROM category;
    END IF;

    -- Free, for the room.
    INSERT INTO items (item_id, name, description, price, base_price, type, category_id, available, time_to_prepare, service)
    SELECT id, name, '', 0, 0, 'veg', essentials, true, minutes,
      jsonb_build_object('group', 'For your room', 'place', place, 'icon', icon, 'many', many, 'ask', ask, 'choices', choices, 'time', at, 'now', now, 'hours', hours)
    FROM (VALUES
      ('5b1f7c1e-3a52-4c5e-9d0a-6f2b8e41a001', 'Fresh towels',     15, 10, 'towel',    true,  '',            '[]'::jsonb,                          false, false, 'null'::jsonb),
      ('5b1f7c1e-3a52-4c5e-9d0a-6f2b8e41a002', 'Clean my room',    15, 20, 'cleaning', false, '',            '[]',                                 true,  true,  '{"from": "09:00", "to": "18:00"}'),
      ('5b1f7c1e-3a52-4c5e-9d0a-6f2b8e41a003', 'Soap, shampoo',    15, 30, 'soap',     false, '',            '[]',                                 false, false, 'null'),
      ('5b1f7c1e-3a52-4c5e-9d0a-6f2b8e41a004', 'Pillow, blanket',  15, 40, 'bed',      false, 'Which one?',  '["Pillow", "Blanket", "Both"]',      false, false, 'null'),
      ('5b1f7c1e-3a52-4c5e-9d0a-6f2b8e41a005', 'Something broken', 30, 50, 'repair',   false, 'What is it?', '["AC", "Hot water", "Wi-Fi", "TV", "Light", "Something else"]', false, false, 'null'),
      ('5b1f7c1e-3a52-4c5e-9d0a-6f2b8e41a006', 'Wake-up call',      0, 60, 'alarm',    false, '',            '[]',                                 true,  false, 'null')
    ) AS free (id, name, minutes, place, icon, many, ask, choices, at, now, hours)
    ON CONFLICT (item_id) DO NOTHING;

    -- What the hotel already sells. Names, prices and minutes stay as staff set them.
    UPDATE items SET service =
      jsonb_build_object('group', known.heading, 'place', place, 'icon', icon, 'many', many, 'ask', ask, 'choices', choices, 'time', at, 'now', false, 'hours', hours)
    FROM (VALUES
      ('443d0fd6-99c7-4cc0-bc97-7a1ddb4d34ea', 'Cars',        110, 'car',     false, 'Which terminal?', '["Terminal 1", "Terminal 2", "Terminal 3"]'::jsonb, true, 'null'::jsonb), -- airport
      ('eedd59fb-beb7-447f-a299-ee9c6ddf3093', 'Cars',        120, 'metro',   false, '', '[]', true,  'null'),
      ('2bf9cddf-872d-4002-baa8-f6ca59947364', 'Cars',        130, 'train',   false, '', '[]', true,  'null'),
      ('726b9bd5-eef0-49f5-9166-674b413cb3c8', 'Cars',        140, 'bus',     false, '', '[]', true,  'null'),
      ('992b8155-9013-41e6-9b04-e10ecf694ae8', 'Cars',        150, 'car',     false, '', '[]', true,  'null'), -- VFS
      ('9146e072-e275-4f27-92ac-7042f81b4945', 'Cars',        160, 'car',     false, '', '[]', true,  'null'), -- half a day
      ('2a414769-42e3-4c21-b274-fdef13970a1c', 'Cars',        170, 'car',     false, '', '[]', true,  'null'), -- the whole day
      ('4241d1f7-6784-482b-9a02-aa132c36bf09', 'Sightseeing', 210, 'tour',    false, '', '[]', true,  'null'), -- Delhi by night
      ('7bb56679-86bc-405f-97ae-294473250976', 'Sightseeing', 220, 'tour',    false, '', '[]', true,  'null'), -- Delhi
      ('1b089388-b724-458f-a70a-7694c04c4456', 'Sightseeing', 230, 'tour',    false, '', '[]', true,  'null'), -- Agra
      ('352735aa-b421-421e-b77b-6a361a9d42b1', 'More',        310, 'haircut', false, '', '[]', true,  '{"from": "17:00", "to": "18:00"}'),
      ('661cdf8a-6a70-4380-b000-dabab0d12e20', 'More',        320, 'print',   true,  '', '[]', false, 'null'),
      ('e5ec2443-a4a1-4354-8c22-bc32cecf12e9', 'More',        330, 'bed',     false, '', '[]', false, 'null'), -- another room
      ('bafc94ad-36cd-4786-a0e4-c1f63f217bc4', 'More',        340, 'towel',   false, '', '[]', false, 'null')  -- a towel to buy
    ) AS known (id, heading, place, icon, many, ask, choices, at, hours)
    WHERE item_id = known.id;

    -- The towel for sale must not look like the free ones, and the barber doesn't need ten hours. Only where
    -- nobody changed the words meanwhile.
    UPDATE items SET name = 'Buy a bath towel' WHERE item_id = 'bafc94ad-36cd-4786-a0e4-c1f63f217bc4' AND name IN ('Bath towel', 'Towel');
    UPDATE items SET description = 'Full size, yours to keep' WHERE item_id = 'bafc94ad-36cd-4786-a0e4-c1f63f217bc4' AND description IN ('Full size', 'Full Sized Bath Towel');
    UPDATE items SET description = 'Terminal 1, 2 or 3' WHERE item_id = '443d0fd6-99c7-4cc0-bc97-7a1ddb4d34ea' AND description = 'Tell us when you need it';
    UPDATE items SET time_to_prepare = 15 WHERE item_id = '352735aa-b421-421e-b77b-6a361a9d42b1' AND time_to_prepare = 600;
  END IF;
END $$;

-- When the guest wants it. Empty: as soon as possible.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS wanted_at timestamptz;

-- What the front desk could not do, and why. The order itself is deleted as before, but the guest reads the reason.
CREATE TABLE IF NOT EXISTS refused_requests (
  order_id text,
  item_id text,
  booking_id text NOT NULL,
  name text NOT NULL,
  qty integer NOT NULL,
  wanted_at timestamptz,
  reason text NOT NULL, -- empty: nothing was said to the guest
  refused_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, item_id)
);
CREATE INDEX IF NOT EXISTS refused_requests_booking ON refused_requests (booking_id);

COMMIT;
