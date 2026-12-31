-- What this guesthouse shows on its website since the version with the potential customers: its cars and trips,
-- and the box for offers, ticked from the start. Another guesthouse with this software gets its own version of this file.
-- The prices stand in the list of the guest app (Manage Items). Safe to run more than once: what is already there stays.
BEGIN;
UPDATE settings SET value = value || '{
  "cars": [
    { "item": "443d0fd6-99c7-4cc0-bc97-7a1ddb4d34ea", "icon": "plane", "name": "Airport pick-up or drop", "note": "Parking at actual cost", "pickUp": "Airport" },
    { "item": "2bf9cddf-872d-4002-baa8-f6ca59947364", "icon": "train", "name": "Railway station pick-up or drop", "note": "Parking at actual cost", "pickUp": "Railway station" },
    { "item": "726b9bd5-eef0-49f5-9166-674b413cb3c8", "icon": "bus", "name": "Bus station drop" },
    { "item": "eedd59fb-beb7-447f-a299-ee9c6ddf3093", "icon": "metro", "name": "Metro drop", "note": "Chhatarpur, Yellow Line" },
    { "item": "992b8155-9013-41e6-9b04-e10ecf694ae8", "icon": "car", "name": "VFS Shivaji Stadium drop" },
    { "item": "9146e072-e275-4f27-92ac-7042f81b4945", "icon": "car", "name": "Half day car", "note": "4 hours, 40 km" },
    { "item": "2a414769-42e3-4c21-b274-fdef13970a1c", "icon": "car", "name": "Full day car", "note": "8 hours, 80 km" },
    { "item": "4241d1f7-6784-482b-9a02-aa132c36bf09", "icon": "tour", "name": "Delhi by night", "note": "4 hours, 40 km, up to 5 people" },
    { "item": "7bb56679-86bc-405f-97ae-294473250976", "icon": "tour", "name": "Delhi darshan", "note": "10 hours, 100 km, up to 3 people" },
    { "item": "1b089388-b724-458f-a70a-7694c04c4456", "icon": "tour", "name": "Taj Mahal, Agra", "note": "Same day return, up to 3 people" }
  ]
}' WHERE key = 'house' AND NOT value ? 'cars';

UPDATE settings SET value = value || '{ "offers": "ticked" }' WHERE key = 'website' AND value ->> 'offers' IS NULL;
COMMIT;
