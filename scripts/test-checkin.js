// A check-in on the live site without a real guest. It makes up three stays in a room "TEST", which
// does not exist, and afterwards takes away everything that came of them.
//
//   sudo docker exec platformAnchorageBackend node scripts/test-checkin.js start
//   sudo docker exec platformAnchorageBackend node scripts/test-checkin.js look
//   sudo docker exec platformAnchorageBackend node scripts/test-checkin.js order
//   sudo docker exec platformAnchorageBackend node scripts/test-checkin.js end
//
// Between "start" and "look" two check in on /checkin: "Own Phone" on a new phone, "Front Desk" on
// one with five check-ins in 30 days. "On The Way" checks in behind the personal link that "start"
// prints, and has arrived once somebody presses Arrived on the page Arrivals.
// End within 35 minutes, or the email after check-in goes out.
// "order" only before a test order of "Own Phone": the guest gets an address nobody is written to.
// They can also eat, once Manage Meals has a plate for them. The kitchen must not be told meanwhile.
require("aws-sdk/lib/maintenance_mode_message").suppress = true;
const AWS = require("aws-sdk");
const https = require("https");
const { Client } = require("pg");

const IDS = ["test-check-in-1", "test-check-in-2", "test-check-in-3"];
const EMAILS = ["own-phone@example.com", "front-desk@example.com"]; // the second one is typed at check-in

// What a stay has instead of an email. The second and the third guest start with one.
const NOBODY = ["own-phone@chotahaathi.com", "front-desk@chotahaathi.com", "on-the-way@chotahaathi.com"];

// WhatsApp can't use the first two. The third is one that nobody has, set aside for films, so that the
// front desk sees the messages of this guest and none can reach anybody.
const PHONES = ["0000000001", "0000000002", "+1 202 555 0103"];

const { DB_USER: user, DB_PASSWORD: password, DB_HOST: host, DB_PORT: port, DB_DATABASE: database } = process.env;
const db = new Client({ user, password, host, port: Number(port), database, ssl: { rejectUnauthorized: false } });
const Bucket = process.env.AWS_BUCKET_NAME;
const storage = new AWS.S3({
  region: process.env.AWS_REGION,
  accessKeyId: process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
});

// Whole minutes, as the forms save them. Seconds in a check-out stand for a change of the room.
async function start() {
  await db.query(
    `INSERT INTO bookings (booking_id, room, guest_name, guest_email, guest_phone, guest_company, guest_vessel,
       guest_rank, guest_id_number, checkin, checkout, meal_veg, meal_non_veg, breakfast, remarks, additional_info)
     SELECT id, 'TEST', name, email, phone, 'TEST', 'TEST', 'TEST', 'TEST',
       date_trunc('minute', now()) + comes * interval '1 minute', date_trunc('minute', now()) + leaves * interval '1 minute', 0, 0, 0, '', ''
     FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::int[], $6::int[]) AS stays (id, name, email, phone, comes, leaves)`,
    [IDS, ["Own Phone", "Front Desk", "On The Way"], [EMAILS[0], NOBODY[1], NOBODY[2]], PHONES, [-1, -1, 120], [120, 120, 300]]
  );
  console.log('Three made-up guests wait to check in to room TEST. Finish with "end".');
  const { linkTo } = require("../dist/service/messages/link.js");
  console.log(`The personal link of On The Way: ${linkTo(IDS[2])}`);
}

async function look() {
  const { rows } = await db.query(
    `SELECT guest_name, guest_email, to_char(checkin AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS arrived,
       array_remove(ARRAY[document_url, document_url_back], NULL) AS photos, a.arrived_at IS NOT NULL AS here
     FROM bookings LEFT JOIN arrivals a USING (booking_id) WHERE booking_id = ANY($1) ORDER BY booking_id`,
    [IDS]
  );
  for (const { guest_name, guest_email, arrived, photos, here } of rows) {
    if (!photos.length) {
      console.log(`${guest_name}: not checked in`);
      continue;
    }
    console.log(here ? `${guest_name}: checked in at ${arrived}, ${guest_email}` : `${guest_name}: the ID is here, the guest comes at ${arrived}`);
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
  const { rows: meals } = await db.query(
    `SELECT b.guest_name, p.meal, p.veg, p.nonveg, to_char(k.came_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS came
     FROM bookings b JOIN meals m USING (booking_id)
     CROSS JOIN LATERAL (VALUES ('breakfast', m.breakfast_veg, m.breakfast_nonveg), ('lunch', m.lunch_veg, m.lunch_nonveg),
       ('dinner', m.dinner_veg, m.dinner_nonveg)) AS p (meal, veg, nonveg)
     LEFT JOIN meal_marks k ON k.booking_id = b.booking_id AND k.day = m.date AND k.meal = p.meal
     WHERE b.booking_id = ANY($1) AND p.veg + p.nonveg > 0
     ORDER BY b.booking_id, m.date, p.meal`,
    [IDS]
  );
  for (const { guest_name, meal, veg, nonveg, came } of meals) {
    console.log(`${guest_name}: ${meal}, ${veg} veg, ${nonveg} non-veg, ${came ? `came at ${came}` : "has not come"}`);
  }
  const { rows: orders } = await db.query("SELECT order_id, status FROM orders WHERE booking_id = ANY($1) ORDER BY order_id", [IDS]);
  for (const { order_id, status } of orders) console.log(`Order ${order_id}: ${status}`);
  const { rows: ratings } = await db.query("SELECT rating FROM feedback WHERE booking_id = ANY($1)", [IDS]);
  for (const { rating } of ratings) console.log(`Rating of the stay: ${rating}`);
  const { rows: messages } = await db.query("SELECT kind, state FROM messages WHERE booking_id = ANY($1) ORDER BY at", [IDS]);
  for (const { kind, state } of messages) console.log(`Message ${kind}: ${state}`);
}

async function order() {
  const { rowCount } = await db.query("UPDATE bookings SET guest_email = $1 WHERE booking_id = $2 AND document_url IS NOT NULL", [NOBODY[0], IDS[0]]);
  if (!rowCount) throw new Error("Own Phone has not checked in yet.");
  console.log("Own Phone can order now, and gets no email about it.");
}

async function end() {
  let stays = 0;
  for (const table of ["bookings", "logs"]) stays += (await db.query(`DELETE FROM ${table} WHERE booking_id = ANY($1)`, [IDS])).rowCount;
  for (const table of ["meals", "meal_marks", "meal_requests", "refused_requests", "arrivals", "messages"]) await db.query(`DELETE FROM ${table} WHERE booking_id = ANY($1)`, [IDS]);
  await db.query("UPDATE meal_told SET plates = plates - $1::text[] WHERE plates ?| $1", [IDS]);
  const { rows } = await db.query("DELETE FROM orders WHERE booking_id = ANY($1) RETURNING order_id::text AS id", [IDS]);
  const orders = rows.map(({ id }) => id);
  await db.query("DELETE FROM order_details WHERE order_id::text = ANY($1)", [orders]);
  const { rows: used } = await db.query("DELETE FROM coupon_usage WHERE order_id = ANY($1) OR user_email = ANY($2) RETURNING usage_id", [orders, NOBODY]);
  await db.query("DELETE FROM coupon_usage_free_items WHERE usage_id = ANY($1)", [used.map(({ usage_id }) => usage_id)]);
  const ratings = (await db.query("DELETE FROM feedback WHERE booking_id = ANY($1)", [IDS])).rowCount;
  await db.query("DELETE FROM guests WHERE email = ANY($1)", [[...EMAILS, ...NOBODY]]);
  await db.query("DELETE FROM chats WHERE phone = ANY($1)", [PHONES.map((phone) => phone.replace(/\D/g, ""))]);
  await db.query("DELETE FROM settings WHERE key = ANY($1)", [
    [...IDS.flatMap((id) => [`check_in_email:${id}`, `tea_time_email:${id}`, `low_rating:stay:${id}`]), ...orders.map((id) => `low_rating:order:${id}`)],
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
  .finally(() => db.end())
  .finally(() => process.exit()); // the link comes from the server's own code, whose timers would go on
