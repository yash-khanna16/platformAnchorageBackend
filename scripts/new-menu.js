// The menu of the new ordering: names, prices, texts, the two offers and the welcome email,
// as they were approved on 29 December 2026.
//
//   node scripts/new-menu.js         shows what it would change, and changes nothing
//   node scripts/new-menu.js go      changes it, and keeps the old values
//   node scripts/new-menu.js undo    puts the old values back
//
// Run it in the live container, once the new server and both new apps are live:
//   sudo docker exec platformAnchorageBackend node scripts/new-menu.js
const { Client } = require("pg");

// Id, name, price in Manage Items (before GST), what the guest pays, text.
const DISHES = [
  ["c110eb58-57a2-4941-bc33-4e5337ee2e4a", "Chai", 47, 49, "Traditional Indian tea"],
  ["a7d6e550-bf3c-4c8e-b1fb-c0a0d19fd2c1", "Hot coffee", 94, 99, "One cup, 200 ml"],
  ["c1dd5b90-8930-4d70-84cc-7a11a94c4db2", "Cold coffee", 142, 149, "Chilled milk and coffee"],
  ["b8c23525-c9ac-46bc-8132-53ced5cde155", "Water bottle", 19, 20, "Bisleri, 250 ml"],
  ["55cc5a20-7437-463d-9719-fb5e4777963f", "Veg Maggi", 94, 99, "One pack of Maggi with fresh vegetables"],
  ["6b3ff587-1424-43aa-bc3c-2e9e19e77d8b", "Egg Maggi", 123, 129, "One pack of Maggi with one egg"],
  ["42f6001c-eba0-4193-9fec-a7f3398263d0", "Plain Maggi", 75, 79, "One pack of Maggi"],
  ["d3022276-29c3-4a8d-8e07-1c643df423a4", "Grilled cheese sandwich", 123, 129, "Veg. Made when you order"],
  ["f541d416-77d0-42f6-aabf-17ecf0f6824e", "Grilled non-veg sandwich", 151, 159, "With cheese. Made when you order"],
  ["040bd577-1b7f-43eb-b40f-4d684e3eb496", "Bread and butter", 56, 59, "Two slices"],
  ["f86aa819-51e4-4af9-a3b2-c0fbbd5ba4e8", "French fries", 142, 149, "A light snack"],
  ["74ed5538-3ddc-43f9-a92f-4521a2d14564", "Onion and potato pakora", 170, 179, "Ten pieces, homemade"],
  ["ec47e466-2fb2-4c12-9ce3-0293c73ad0c6", "Paneer pakora", 170, 179, "Eight pieces"],
  ["f208c27d-b591-47e5-a226-015aada9e722", "Fried chicken", 380, 399, "About 350 to 400 g"],
  ["61b228f8-4b5a-46f2-a905-f43d0701febb", "Omelette", 113, 119, "Two eggs with vegetables"],
  ["3301e048-3d7f-4a6d-adf9-4cb2b4005c5a", "Boiled eggs", 94, 99, "Three eggs, onion and tomato"],
  ["ee6ec02f-14d2-46b3-a5ea-d0ce49522288", "Fried eggs", 113, 119, "Three eggs"],
  ["25c23b99-e4df-49f4-8e2d-018ce58853e8", "Plain omelette", 104, 109, "Two eggs"],
  ["8eb29ae9-160f-45a2-a361-d12804950e16", "Cheese omelette", 142, 149, "Two eggs with cheese"],
  ["8f8294ef-08f4-46e5-ac9b-bb6e5cefb992", "Poached eggs", 75, 79, "Two eggs"],
  ["99c66981-029a-4c57-9ff3-eb2f3f8efc3a", "Scrambled eggs", 151, 159, "Two eggs, with bread and butter"],
  ["ee98c3db-089f-4844-bf84-b92a6a92d4e6", "Aloo paratha", 170, 179, "Two, with curd and pickle"],
  ["2670c5bd-304b-4091-b5c6-a1ad5008c5c0", "Dal with roti or rice", 180, 189, "Dal of the day, 4 rotis or rice"],
  ["c6e00e05-4680-40c4-91f9-a05775f6610f", "Paneer butter masala", 180, 189, "With 4 rotis or rice"],
  ["f6c11c04-6897-4fc5-9aa4-11683220f177", "Egg curry", 161, 169, "Two eggs, with 4 rotis or rice"],
  ["ebad329b-849f-49c6-87ab-d93abefd6076", "Veg pulao", 151, 159, "Rice with vegetables, serves 1"],
  ["1d9f7c08-8684-4d03-896d-ab7b4a15363c", "Khichdi with curd", 151, 159, "Vegetable khichdi, serves 1"],
];

// Id, name, text. The prices of the essentials stay as they are.
const ESSENTIALS = [
  ["443d0fd6-99c7-4cc0-bc97-7a1ddb4d34ea", "Airport drop", "Tell us when you need it"],
  ["eedd59fb-beb7-447f-a299-ee9c6ddf3093", "Metro drop", "Chhatarpur, Yellow Line"],
  ["2bf9cddf-872d-4002-baa8-f6ca59947364", "Railway station drop", "Tell us when you need it"],
  ["726b9bd5-eef0-49f5-9166-674b413cb3c8", "Bus station drop", "Tell us when you need it"],
  ["992b8155-9013-41e6-9b04-e10ecf694ae8", "VFS Shivaji Stadium drop", "Drop only. For the return, ask reception"],
  ["9146e072-e275-4f27-92ac-7042f81b4945", "Half day car", "4 hours, 40 km"],
  ["2a414769-42e3-4c21-b274-fdef13970a1c", "Full day car", "8 hours, 80 km"],
  ["4241d1f7-6784-482b-9a02-aa132c36bf09", "Delhi by night", "4 hours, 40 km, up to 5 people"],
  ["7bb56679-86bc-405f-97ae-294473250976", "Delhi darshan", "Up to 10 hours and 100 km, up to 3 people"],
  ["1b089388-b724-458f-a70a-7694c04c4456", "Agra, Mathura, Vrindavan", "Same day return, up to 3 people"],
  ["e5ec2443-a4a1-4354-8c22-bc32cecf12e9", "Room upgrade", "If a room is free"],
  ["bafc94ad-36cd-4786-a0e4-c1f63f217bc4", "Bath towel", "Full size"],
  ["661cdf8a-6a70-4380-b000-dabab0d12e20", "Colour printout", "Send the PDF to reception"],
  ["352735aa-b421-421e-b77b-6a361a9d42b1", "Haircut", "Mondays at 5 pm"],
];

const CHAI = DISHES[0][0];
const OFFERS = [
  { code: "CHECKIN200", type: "free_item", title: "Free chai with your first order", text: "With any snack or meal", minimum: null, groups: ["quick bites", "eggs", "meals"], free: CHAI },
  { code: "WELCOME50", type: "flat_discount", title: "₹50 off", text: "On orders from ₹299", minimum: 299, groups: [], free: null },
];
const SWITCHED_OFF = "FLAT25";
const LAST_DAY = "2029-01-26T00:00:00+05:30"; // for an offer that has already ended

// The server fills in the guest's name, the room number and the booking number.
const WELCOME = `Dear Guest,

Welcome to Anchorage. We look forward to your stay with us.

Breakfast is served from 7 to 10 am and dinner from 7 to 10 pm. Between meals and at night you can order tea, Maggi, sandwiches and more from your phone.

Free chai with your first order, with any snack or meal.

See the menu: https://orders.platformanchorage.com/home?room=roomnumber&utm_source=welcome_email&utm_medium=email

If you need any assistance or have any questions, please contact our front desk or call our 24x7 number +91 8287340468.

To know more about our founders, watch this video: https://youtu.be/Dx91cUGQwCo

Best regards,
Team Anchorage`;

const KEPT = "before_new_menu"; // where the old values wait in the settings table
const LISTS = ["coupon_free_item", "coupon_category_restriction", "coupon_item_restriction", "coupon_user_restriction"];
const finalPrice = (price) => Number(price) + Math.round((Number(price) * 5) / 100);

async function run(mode, db) {
  const all = async (text, values) => (await db.query(text, values)).rows;
  const one = async (text, values) => {
    const { rowCount } = await db.query(text, values);
    if (rowCount !== 1) throw new Error(`expected 1 row but found ${rowCount}: ${text.trim().slice(0, 60)}... ${String(values[0]).slice(0, 40)}`);
  };

  const ready = await all("SELECT 1 FROM information_schema.columns WHERE table_name = 'items' AND column_name = 'day_and_night'");
  if (ready.length === 0) throw new Error("the database script of the new ordering has not run yet");
  const [kept] = await all("SELECT value, modified_at FROM settings WHERE key = $1", [KEPT]);

  if (mode === "undo") {
    if (!kept) throw new Error("there are no old values to put back");
    const old = kept.value;
    for (const item of old.items) {
      await db.query("UPDATE items SET name = $2, description = $3, price = $4 WHERE item_id = $1", [item.item_id, item.name, item.description, item.price]);
    }
    const ids = old.coupons.map((coupon) => coupon.coupon_id);
    for (const coupon of old.coupons) {
      await db.query(
        `UPDATE coupons c SET coupon_type_description = o.coupon_type_description, description = o.description, discount_value = o.discount_value,
           min_order_value = o.min_order_value, start_date = o.start_date, end_date = o.end_date, usage_limit = o.usage_limit,
           user_usage_limit = o.user_usage_limit, is_active = o.is_active, modified_at = o.modified_at
         FROM jsonb_populate_record(NULL::coupons, $1) o WHERE c.coupon_id = o.coupon_id`,
        [JSON.stringify(coupon)]
      );
    }
    for (const list of LISTS) {
      await db.query(`DELETE FROM ${list} WHERE coupon_id = ANY($1::text[])`, [ids]);
      await db.query(`INSERT INTO ${list} SELECT * FROM jsonb_populate_recordset(NULL::${list}, $1)`, [JSON.stringify(old[list])]);
    }
    await one("UPDATE emails SET content = $1, subject = $2 WHERE template_name = 'welcome'", [old.welcome.content, old.welcome.subject]);
    await db.query("DELETE FROM settings WHERE key = $1", [KEPT]);
    console.log(`The values from before are back: ${old.items.length} items, ${old.coupons.length} offers and the welcome email.`);
    return;
  }

  // ---- What is there now
  const wanted = [...DISHES.map(([id]) => id), ...ESSENTIALS.map(([id]) => id)];
  const lock = mode === "go" ? "FOR UPDATE" : "";
  const items = await all(`SELECT item_id, name, description, price FROM items WHERE item_id = ANY($1::text[]) ${lock}`, [wanted]);
  const now = (id) => {
    const item = items.find((one) => one.item_id === id);
    if (!item) throw new Error(`an item is not there any more: ${[...DISHES, ...ESSENTIALS].find((one) => one[0] === id)[1]}`);
    return item;
  };
  const codes = [...OFFERS.map((offer) => offer.code), SWITCHED_OFF];
  const coupons = (await all(`SELECT to_jsonb(c) AS row FROM coupons c WHERE code = ANY($1::text[]) ${lock}`, [codes])).map(({ row }) => row);
  const ids = coupons.map((coupon) => coupon.coupon_id);
  const [welcome] = await all("SELECT content, subject FROM emails WHERE template_name = 'welcome'");
  const old = { items, coupons, welcome };
  for (const list of LISTS) old[list] = (await all(`SELECT to_jsonb(l) AS row FROM ${list} l WHERE coupon_id = ANY($1::text[])`, [ids])).map(({ row }) => row);

  // ---- What changes
  const was = (item, name, price) => {
    const before = `${item.name.trim()} ₹${finalPrice(item.price)}`;
    const after = `${name} ₹${finalPrice(price)}`;
    return before === after ? `${after} (stays)` : `${before}  ->  ${after}`;
  };
  console.log("Dishes, with the price a guest pays:");
  for (const [id, name, price, final] of DISHES) {
    if (finalPrice(price) !== final) throw new Error(`the price of ${name} does not add up`);
    console.log(`  ${was(now(id), name, price)}`);
  }
  console.log("Essentials:");
  for (const [id, name] of ESSENTIALS) console.log(`  ${was(now(id), name, now(id).price)}`);
  console.log("Offers:");
  for (const offer of OFFERS) {
    const coupon = coupons.find((row) => row.code === offer.code);
    if (!coupon || coupon.coupon_type !== offer.type) throw new Error(`the coupon ${offer.code} is not there, or is of another type`);
    offer.id = coupon.coupon_id;
    console.log(`  ${offer.code}: ${coupon.coupon_type_description} / ${coupon.description}  ->  ${offer.title} / ${offer.text}`);
  }
  console.log(`  ${SWITCHED_OFF}: off`);
  console.log("Welcome email: gets the offer and the link to the menu");
  if (mode !== "go") return;

  await db.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING", [KEPT, JSON.stringify(old)]);
  for (const [id, name, price, , text] of DISHES) await one("UPDATE items SET name = $2, description = $3, price = $4 WHERE item_id = $1", [id, name, text, price]);
  for (const [id, name, text] of ESSENTIALS) await one("UPDATE items SET name = $2, description = $3 WHERE item_id = $1", [id, name, text]);
  for (const offer of OFFERS) {
    await one(
      `UPDATE coupons SET coupon_type_description = $2, description = $3, min_order_value = $4, usage_limit = NULL, user_usage_limit = '1', is_active = true,
         end_date = CASE WHEN end_date > now() THEN end_date ELSE $5::timestamptz END, modified_at = now()
       WHERE coupon_id = $1`,
      [offer.id, offer.title, offer.text, offer.minimum, LAST_DAY]
    );
    for (const list of LISTS) await db.query(`DELETE FROM ${list} WHERE coupon_id = $1`, [offer.id]);
    if (offer.free) await one("INSERT INTO coupon_free_item (coupon_id, item_id, qty, created_at, modified_at) VALUES ($1, $2, 1, now(), now())", [offer.id, offer.free]);
    for (const group of offer.groups) {
      await one(
        "INSERT INTO coupon_category_restriction (coupon_id, category_id, is_allowed, created_at, modified_at) SELECT $1, category_id, 'true', now(), now() FROM category WHERE lower(trim(category)) = $2",
        [offer.id, group]
      );
    }
  }
  await db.query("UPDATE coupons SET is_active = false, modified_at = now() WHERE code = $1", [SWITCHED_OFF]);
  await one("UPDATE emails SET content = $1 WHERE template_name = 'welcome'", [WELCOME]);
}

(async () => {
  const mode = process.argv[2] ?? "show";
  if (!["show", "go", "undo"].includes(mode)) throw new Error("say nothing, go or undo");
  const { DB_USER: user, DB_PASSWORD: password, DB_HOST: host, DB_PORT: port, DB_DATABASE: database } = process.env;
  const db = new Client({ user, password, host, port: Number(port), database, ssl: { rejectUnauthorized: false } });
  await db.connect();
  // All or nothing: an error before COMMIT leaves everything as it was.
  await db.query(mode === "show" ? "BEGIN" : "BEGIN; SET LOCAL lock_timeout = '5s'");
  await run(mode, db);
  await db.query(mode === "show" ? "ROLLBACK" : "COMMIT");
  console.log(mode === "show" ? "\nNothing was changed. To do it: node scripts/new-menu.js go" : "\nDONE.");
  process.exit(0);
})().catch((error) => {
  console.error(`\nSTOPPED, nothing was changed: ${error.message}`);
  process.exit(1);
});
