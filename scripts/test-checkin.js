// A check-in on the live site without a real guest. It makes up two stays in a room "TEST", which
// does not exist, and afterwards takes away everything that came of them.
//
//   sudo docker exec platformAnchorageBackend node scripts/test-checkin.js start
//   sudo docker exec platformAnchorageBackend node scripts/test-checkin.js look
//   sudo docker exec platformAnchorageBackend node scripts/test-checkin.js order
//   sudo docker exec platformAnchorageBackend node scripts/test-checkin.js end
//
// Between "start" and "look" both check in on /checkin: "Own Phone" on a new phone, "Front Desk" on
// one with five check-ins in 30 days. End within 35 minutes, or the email after check-in goes out.
// "order" only before a test order of "Own Phone": the guest gets an address nobody is written to.
require("aws-sdk/lib/maintenance_mode_message").suppress = true;
const AWS = require("aws-sdk");
const https = require("https");
const { Client } = require("pg");

const IDS = ["test-check-in-1", "test-check-in-2"];
const EMAILS = ["own-phone@example.com", "front-desk@example.com"]; // the second one is typed at check-in

// What a stay has instead of an email. The second guest starts with one.
const NOBODY = ["own-phone@chotahaathi.com", "front-desk@chotahaathi.com"];

const { DB_USER: user, DB_PASSWORD: password, DB_HOST: host, DB_PORT: port, DB_DATABASE: database } = process.env;
const db = new Client({ user, password, host, port: Number(port), database, ssl: { rejectUnauthorized: false } });
const Bucket = process.env.AWS_BUCKET_NAME;
const storage = new AWS.S3({
  region: process.env.AWS_REGION,
  accessKeyId: process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
});

async function start() {
  await db.query(
    `INSERT INTO bookings (booking_id, room, guest_name, guest_email, guest_phone, guest_company, guest_vessel,
       guest_rank, guest_id_number, checkin, checkout, meal_veg, meal_non_veg, breakfast, remarks, additional_info)
     SELECT id, 'TEST', name, email, '000000000' || right(id, 1), 'TEST', 'TEST', 'TEST', 'TEST',
       now() - interval '1 minute', now() + interval '2 hours', 0, 0, 0, '', ''
     FROM unnest($1::text[], $2::text[], $3::text[]) AS stays (id, name, email)`,
    [IDS, ["Own Phone", "Front Desk"], [EMAILS[0], NOBODY[1]]]
  );
  console.log('Two made-up guests wait to check in to room TEST. Finish with "end".');
}

async function look() {
  const { rows } = await db.query(
    `SELECT guest_name, guest_email, to_char(checkin AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS arrived,
       array_remove(ARRAY[document_url, document_url_back], NULL) AS photos
     FROM bookings WHERE booking_id = ANY($1) ORDER BY booking_id`,
    [IDS]
  );
  for (const { guest_name, guest_email, arrived, photos } of rows) {
    if (!photos.length) {
      console.log(`${guest_name}: not checked in`);
      continue;
    }
    console.log(`${guest_name}: checked in at ${arrived}, ${guest_email}`);
    for (const address of photos) {
      const { host, pathname } = new URL(address);
      const file = storage.headObject({ Bucket, Key: pathname.slice(1) }).promise();
      console.log(await file.then(
        ({ ContentType, ContentLength }) => `  photo saved: ${ContentType}, ${Math.round(ContentLength / 1024)} KB`,
        ({ code }) => `  PHOTO MISSING: ${code}`
      ));
      const stranger = await new Promise((done) => {
        https.request({ method: "HEAD", host, path: pathname }, (answer) => done(answer.statusCode)).on("error", (error) => done(error.code)).end();
      });
      console.log(stranger === 403 ? "  closed to strangers" : `  A STRANGER GETS: ${stranger}`);
    }
  }
  if (!rows.length) console.log("There is no test at the moment.");
  const { rows: orders } = await db.query("SELECT order_id, status FROM orders WHERE booking_id = ANY($1) ORDER BY order_id", [IDS]);
  for (const { order_id, status } of orders) console.log(`Order ${order_id}: ${status}`);
  const { rows: ratings } = await db.query("SELECT rating FROM feedback WHERE booking_id = ANY($1)", [IDS]);
  for (const { rating } of ratings) console.log(`Rating of the stay: ${rating}`);
}

async function order() {
  const { rowCount } = await db.query("UPDATE bookings SET guest_email = $1 WHERE booking_id = $2 AND document_url IS NOT NULL", [NOBODY[0], IDS[0]]);
  if (!rowCount) throw new Error("Own Phone has not checked in yet.");
  console.log("Own Phone can order now, and gets no email about it.");
}

async function end() {
  let stays = 0;
  for (const table of ["bookings", "logs"]) stays += (await db.query(`DELETE FROM ${table} WHERE booking_id = ANY($1)`, [IDS])).rowCount;
  const { rows } = await db.query("DELETE FROM orders WHERE booking_id = ANY($1) RETURNING order_id::text AS id", [IDS]);
  const orders = rows.map(({ id }) => id);
  await db.query("DELETE FROM order_details WHERE order_id::text = ANY($1)", [orders]);
  const { rows: used } = await db.query("DELETE FROM coupon_usage WHERE order_id = ANY($1) OR user_email = ANY($2) RETURNING usage_id", [orders, NOBODY]);
  await db.query("DELETE FROM coupon_usage_free_items WHERE usage_id = ANY($1)", [used.map(({ usage_id }) => usage_id)]);
  const ratings = (await db.query("DELETE FROM feedback WHERE booking_id = ANY($1)", [IDS])).rowCount;
  await db.query("DELETE FROM guests WHERE email = ANY($1)", [[...EMAILS, ...NOBODY]]);
  await db.query("DELETE FROM settings WHERE key = ANY($1)", [
    [...IDS.flatMap((id) => [`check_in_email:${id}`, `low_rating:stay:${id}`]), ...orders.map((id) => `low_rating:order:${id}`)],
  ]);
  const { rows: photos } = await db.query("SELECT name FROM checkin_photos WHERE booking_id = ANY($1)", [IDS]);
  for (const { name } of photos) {
    await storage.deleteObject({ Bucket, Key: name }).promise();
    await db.query("DELETE FROM checkin_photos WHERE name = $1", [name]);
  }
  console.log(`${stays} made-up stays and ${photos.length} photos are gone.`);
  if (orders.length || ratings) console.log(`${orders.length} orders and ${ratings} ratings are gone.`);
}

const work = { start: async () => { await end(); await start(); }, look, order, end }[process.argv[2]];
if (!work) {
  console.log("Say start, look, order or end.");
  process.exit(1);
}
db.connect()
  .then(work)
  .then(() => console.log("DONE."))
  .catch((error) => {
    console.log(`STOPPED: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => db.end());
