// For the checks in this folder: a staff login for two minutes, for somebody who really has one.
// Nothing is changed. Run it where the backend's settings are.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const jwt = require("jsonwebtoken");
const { Client } = require("pg");

const { JWT_SECRET_KEY: secret, DB_USER: user, DB_PASSWORD: password, DB_HOST: host, DB_PORT: port, DB_DATABASE: database } = process.env;

export async function readLogins() {
  const db = new Client({ user, password, host, port: Number(port), database, ssl: { rejectUnauthorized: false } });
  await db.connect();
  try {
    return (await db.query("SELECT email, role, session, access FROM admin")).rows;
  } finally {
    await db.end();
  }
}

export const tokenFor = ({ email, role, session }) => jwt.sign({ email, role, ...(session ? { session } : {}) }, secret, { expiresIn: "2m" });
export const guestToken = () => jwt.sign({ guest: "release-check" }, secret, { expiresIn: "2m" });
