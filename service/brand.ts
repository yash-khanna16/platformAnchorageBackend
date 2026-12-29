// Who we are and which companies stay here, for pages that anybody can open.
import pool from "../db";

// `file` is a fingerprint of the picture: a changed logo has a new address, so browsers can keep it.
type Company = { id: string; name: string; logo: { file: string; width: number; height: number } | null };
type Brand = { name: string | null; since: number | null; companies: Company[] };

export async function readBrand(): Promise<Brand> {
  const [{ rows: brand }, { rows: companies }] = await Promise.all([
    pool.query("SELECT value FROM settings WHERE key = 'brand'"),
    pool.query(
      `SELECT id, name, CASE WHEN logo IS NOT NULL THEN
         json_build_object('file', md5(logo), 'width', logo_width, 'height', logo_height) END AS logo
       FROM companies WHERE shown ORDER BY position, lower(name), id`
    ),
  ]);
  const { name = null, since = null } = brand[0]?.value ?? {};
  return { name, since, companies };
}

export async function readLogo(file: string): Promise<{ logo: Buffer; type: string } | undefined> {
  if (!/^[0-9a-f]{32}$/.test(file)) return undefined;
  const { rows } = await pool.query("SELECT logo, logo_type AS type FROM companies WHERE shown AND md5(logo) = $1 LIMIT 1", [file]);
  return rows[0];
}
