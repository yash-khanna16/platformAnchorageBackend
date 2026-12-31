-- The website of this guesthouse says in one sentence that there are cars too, in place of the list with
-- ten prices. In the list stay the pick-ups that guests can add while they book.
-- Another guesthouse with this software gets its own version of this file. Safe to run more than once: a sentence that is there stays.
BEGIN;
UPDATE settings SET value = jsonb_set(value, '{site,cars}', '"Airport and railway station pick-up and drop, a car for the day, and sightseeing."')
WHERE key = 'house' AND NOT value -> 'site' ? 'cars';

UPDATE settings SET value = jsonb_set(value, '{cars}', (
  SELECT coalesce(jsonb_agg(car ORDER BY nr), '[]') FROM jsonb_array_elements(value -> 'cars') WITH ORDINALITY AS list (car, nr) WHERE car ? 'pickUp'
)) WHERE key = 'house' AND jsonb_typeof(value -> 'cars') = 'array';
COMMIT;
