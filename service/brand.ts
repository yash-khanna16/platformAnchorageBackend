// Who we are and which companies stay here, for pages that anybody can open. Staff change the
// companies on the page "Website" in the portal.
import pool, { withTransaction } from "../db";
import { BadInput } from "./ordering/errors";

// `file` is a fingerprint of the picture: a changed logo has a new address, so browsers can keep it.
type Company = { id: string; name: string; logo: { file: string; width: number; height: number } | null };
type Brand = { name: string | null; since: number | null; companies: Company[] };

export async function readBrand(): Promise<Brand> {
  const [{ rows }, companies] = await Promise.all([pool.query("SELECT value FROM settings WHERE key = 'brand'"), readCompanies()]);
  const { name = null, since = null } = rows[0]?.value ?? {};
  return { name, since, companies };
}

export async function readCompanies(): Promise<Company[]> {
  const { rows } = await pool.query(
    `SELECT id, name, CASE WHEN logo IS NOT NULL THEN
       json_build_object('file', md5(logo), 'width', logo_width, 'height', logo_height) END AS logo
     FROM companies WHERE shown ORDER BY position, lower(name), id`
  );
  return rows;
}

export async function readLogo(file: string): Promise<{ logo: Buffer; type: string } | undefined> {
  if (!/^[0-9a-f]{32}$/.test(file)) return undefined;
  const { rows } = await pool.query("SELECT logo, logo_type AS type FROM companies WHERE shown AND md5(logo) = $1 LIMIT 1", [file]);
  return rows[0];
}

// ---- Changed by staff

// The page in the portal has made one tone of the picture and cut it to this size.
const [WIDEST, HIGHEST, HEAVIEST] = [480, 160, 60_000];

function pictureOf({ picture, width, height }: any) {
  const bytes = Buffer.from(typeof picture === "string" ? picture : "", "base64");
  const type = bytes.toString("latin1", 1, 4) === "PNG" ? "image/png" : bytes.toString("latin1", 8, 12) === "WEBP" ? "image/webp" : null;
  const fits = (size: unknown, most: number) => Number.isInteger(size) && (size as number) > 0 && (size as number) <= most;
  if (!type || bytes.length > HEAVIEST || !fits(width, WIDEST) || !fits(height, HIGHEST)) throw new BadInput("This logo could not be saved. Please choose the picture again.");
  return [bytes, type, width, height];
}

// The page makes the `id`, so that saving twice can't make two companies. Without a `logo` the
// picture stays as it is, with null it goes.
export async function saveCompany(given: { id?: unknown; name?: unknown; logo?: unknown }): Promise<Company[]> {
  const id = typeof given.id === "string" ? given.id : "";
  if (!/^[\w-]{1,60}$/.test(id)) throw new BadInput("Something is missing. Please reload the page.");
  const name = typeof given.name === "string" ? given.name.replace(/\s+/g, " ").trim() : "";
  if (name.length < 2 || name.length > 60) throw new BadInput("Please enter the name of the company.");
  const picture = given.logo ? pictureOf(given.logo) : [null, null, null, null];

  await withTransaction(async (db) => {
    const { rows } = await db.query("SELECT 1 FROM companies WHERE shown AND lower(name) = lower($1) AND id <> $2", [name, id]);
    if (rows.length > 0) throw new BadInput(`${name} is already in the list.`);
    await db.query(
      `INSERT INTO companies (id, name, position) SELECT $1, $2, coalesce(max(position), 0) + 1 FROM companies
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, shown = true, changed_at = now()`,
      [id, name]
    );
    if (given.logo !== undefined) await db.query("UPDATE companies SET logo = $2, logo_type = $3, logo_width = $4, logo_height = $5 WHERE id = $1", [id, ...picture]);
  });
  return readCompanies();
}

// It stays in the table without being shown, in case it was a slip.
export async function removeCompany(id: unknown): Promise<Company[]> {
  await pool.query("UPDATE companies SET shown = false, changed_at = now() WHERE id = $1", [String(id)]);
  return readCompanies();
}
