-- The new guest ordering. It only adds things, so the version before it keeps working.
-- Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '5s'; -- rather stop than make the live app wait

-- What staff can change without a release.
CREATE TABLE IF NOT EXISTS settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  modified_at timestamptz NOT NULL DEFAULT now()
);

-- Dishes that can also be ordered while the full kitchen is closed. The first ones are
-- set here once; after that staff decide on the Manage Items page.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'items' AND column_name = 'day_and_night'
  ) THEN
    ALTER TABLE items ADD COLUMN day_and_night boolean NOT NULL DEFAULT false;
    UPDATE items SET day_and_night = true WHERE item_id IN (
      'c110eb58-57a2-4941-bc33-4e5337ee2e4a', -- tea
      'a7d6e550-bf3c-4c8e-b1fb-c0a0d19fd2c1', -- hot coffee
      'c1dd5b90-8930-4d70-84cc-7a11a94c4db2', -- cold coffee
      'b8c23525-c9ac-46bc-8132-53ced5cde155', -- water bottle
      '55cc5a20-7437-463d-9719-fb5e4777963f', -- vegetable Maggi
      '6b3ff587-1424-43aa-bc3c-2e9e19e77d8b', -- egg Maggi
      '42f6001c-eba0-4193-9fec-a7f3398263d0', -- plain Maggi
      'd3022276-29c3-4a8d-8e07-1c643df423a4', -- grilled cheese sandwich
      'f541d416-77d0-42f6-aabf-17ecf0f6824e', -- grilled non-veg sandwich
      '040bd577-1b7f-43eb-b40f-4d684e3eb496' -- bread and butter
    );
  END IF;
END $$;

-- order_key: sending the same order twice can't create two.
-- accepted_at and delivered_at: so the guest can see when each step happened.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS order_key text,
  ADD COLUMN IF NOT EXISTS accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS orders_order_key ON orders (order_key);

COMMIT;
