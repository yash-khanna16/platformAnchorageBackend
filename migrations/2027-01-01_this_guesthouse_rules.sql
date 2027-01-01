-- The house rules on the website of this guesthouse, one line shorter. Who may book stays the same.
-- Safe to run more than once: the other rules stay as they are.
UPDATE settings SET value = jsonb_set(value, '{site,rules}', (value #> '{site,rules}') - 'Unmarried couples are welcome.')
WHERE key = 'house' AND value #> '{site,rules}' ? 'Unmarried couples are welcome.';
