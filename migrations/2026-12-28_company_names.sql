-- Other ways staff have typed a company's name, and the name it is counted under in Analytics.
--
-- Only for names the server cannot match by itself, such as a slip of the keyboard or a short
-- form. Capitals, spaces, dots, dashes and "Pvt Ltd" need no row (see service/companynames.ts).
--
-- The names are not in this file, because this code is public.
--
-- Safe to run more than once. Run it BEFORE deploying the backend.

CREATE TABLE IF NOT EXISTS company_names (
  typed character varying PRIMARY KEY,
  company character varying NOT NULL
);
