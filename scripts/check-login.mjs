// For the checks of a release: a staff login for two minutes, for somebody who really has one.
// It does not count as if that person had been here. Run it where the backend's settings are.
//
// By itself it prints one with full access. The staff app's scripts/deploy.sh asks for it:
//   sudo docker exec platformAnchorageBackend node scripts/check-login.mjs
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url);
const jwt = require("jsonwebtoken");
const { Client } = require("pg");

const { JWT_SECRET_KEY: secret, DB_USER: user, DB_PASSWORD: password, DB_HOST: host, DB_PORT: port, DB_DATABASE: database } = process.env;

export async function withDatabase(work) {
  const db = new Client({ user, password, host, port: Number(port), database, ssl: { rejectUnauthorized: false } });
  await db.connect();
  try {
    return await work(db);
  } finally {
    await db.end();
  }
}
export const readLogins = () => withDatabase(async (db) => (await db.query("SELECT email, role, session, access FROM admin")).rows);

export const tokenFor = ({ email, role, session }) =>
  jwt.sign({ email, role, check: true, ...(session ? { session } : {}) }, secret, { expiresIn: "2m" });
export const guestToken = () => jwt.sign({ guest: "release-check" }, secret, { expiresIn: "2m" });

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const owner = (await readLogins()).find(({ access }) => access.includes("full"));
  if (owner) console.log(tokenFor(owner));
}
