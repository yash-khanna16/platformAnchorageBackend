// Runs a database script with the live server's own settings. On the server, from the
// folder of the new version, while the old version is still live:
//
//   sudo docker exec -i platformAnchorageBackend node -e "$(cat scripts/run-sql.js)" < migrations/<file>.sql
const { Client } = require("pg");

const { DB_USER: user, DB_PASSWORD: password, DB_HOST: host, DB_PORT: port, DB_DATABASE: database } = process.env;
let sql = "";
process.stdin.on("data", (part) => (sql += part));
process.stdin.on("end", async () => {
  const db = new Client({ user, password, host, port: Number(port), database, ssl: { rejectUnauthorized: false } });
  try {
    if (!sql.trim()) throw new Error("no script came in");
    await db.connect();
    await db.query(sql);
    console.log("DONE. The database script has run.");
    process.exit(0);
  } catch (error) {
    console.log(`STOPPED: ${error.message}`);
    process.exit(1);
  }
});
