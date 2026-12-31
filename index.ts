import bodyParser from "body-parser";
import express, { Request, Response } from "express";
const cookieParser = require("cookie-parser");
import cors from "cors";
import guestRoutes from "./routes/guestroutes";
import { loginAdmin } from "./controllers/staffcontroller";
import { hear, hello } from "./controllers/whatsappcontroller";
import { startMessages } from "./service/messages/send";
import { restoreWelcomeEmails } from "./service/guestservice";
import { gate, guestRules, mealRules, messageRules, orderRules, reportRules, tripRules, websiteRules } from "./service/staff/access";
import { signedIn } from "./service/staff/login";
import { caretakerOnly } from "./service/staff/caretakers";
import analyticsroutes from "./routes/analyticroutes";
import messageRoutes from "./routes/messageroutes";
import movementroutes from "./routes/movementroutes";
import cosAdminRoutes from "./routes/cosAdminRoutes";
import cosroutes from "./routes/cosroutes";
import { caretakerMealRoutes, deskMealRoutes } from "./routes/mealroutes";
import orderingroutes from "./routes/orderingroutes";
import staffRoutes from "./routes/staffroutes";
import { siteRoutes, websiteAdminRoutes } from "./routes/websiteroutes";
import brandRoutes from "./routes/brandroutes";
import { deleteOldPhotos } from "./service/ordering/checkin";
import { startCheckInEmails, startTeaTimeEmails, startThankYouEmails } from "./service/ordering/followups";
import { startSorryEmails } from "./service/ordering/lowratings";
import { startWebsiteEmails } from "./service/website/mail";
import cron from "node-cron";
import pool from "./db";
import http from "http";
import dotenv from "dotenv";
import { initializeSocket } from "./socket";
import AWS from "aws-sdk";
import dayjs from "dayjs";
import nodemailer from "nodemailer";

dotenv.config();

// A failed request must never take the whole server down. Log it and carry on.
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason);
});

const app = express();
const port = 8000;

app.use("/api/whatsapp", express.raw({ type: "application/json", limit: "5mb" })); // signed as it comes, so it is read later
app.use(express.json());
app.use(cors());
app.use(bodyParser.json());

const server = http.createServer(app);

initializeSocket(server); // Initialize Socket.IO with the server

server.listen(port, () => {
  console.log(`Server is running on port: http://localhost:${port}`);
});

// While a release is tested beside the live server, only the live one sends emails.
if (!process.env.TRIAL) {
  restoreWelcomeEmails().catch((error) => console.error("Error restoring welcome emails:", error));
  startCheckInEmails();
  startTeaTimeEmails();
  startThankYouEmails();
  startSorryEmails();
  startMessages();
  startWebsiteEmails();
}
// app.get("/abc",async function(req:Request,res:Response){
//     const {password}=req.body;
//     const hashPassword=await bcrypt.hash(password,10);
//     console.log(hashPassword);
//     res.send("password mil gya :)");
// })

app.get("/loginAdmin", loginAdmin);

app.use("/api/staff", staffRoutes);
app.use("/api/admin/cos", signedIn, gate(orderRules), cosAdminRoutes);
app.use("/api/admin/website", signedIn, gate(websiteRules), websiteAdminRoutes);
app.use("/api/admin/meals", signedIn, gate(mealRules), deskMealRoutes);
app.use("/api/admin/messages", signedIn, gate(messageRules), messageRoutes);
app.use("/api/admin", signedIn, gate(guestRules), guestRoutes);
app.use("/api/analytics", signedIn, gate(reportRules), analyticsroutes);
app.use("/api/movement", signedIn, gate(tripRules), movementroutes);
app.use("/api/meals", caretakerOnly, caretakerMealRoutes);
app.use("/api/cos", cosroutes);
app.use("/api/ordering", orderingroutes);
app.use("/api/site", siteRoutes);
app.use("/api/brand", brandRoutes);
app.get("/api/whatsapp/:word?", hello);
app.post("/api/whatsapp/:word?", hear);

// app.get("/test", (req:Request, res:Response)=>{
//     pool.query("SELECT *FROM guests").then((results:any)=>{
//         res.send(results.rows);
//     }).catch((error:any)=>{
//         res.send(error);
//     })
// })

async function moveExpiredBookings() {
  try {
    let query = `
        WITH moved_rows AS (
          DELETE FROM bookings
          WHERE checkout < NOW()
          RETURNING *
        )
        INSERT INTO logs (booking_id, checkin, checkout, guest_email, meal_veg, meal_non_veg, remarks, additional_info, room, breakfast,document_url,document_url_back,guest_name,guest_phone,guest_company,guest_vessel,guest_rank,guest_id_number)
        SELECT booking_id, checkin, checkout, guest_email, meal_veg, meal_non_veg, remarks, additional_info, room, breakfast,document_url,document_url_back,guest_name,guest_phone,guest_company,guest_vessel,guest_rank,guest_id_number
        FROM moved_rows;
      `;

    await pool.query(query);
    console.log("Expired bookings moved to logs table");

    query = `
      WITH valid_movements AS (
          SELECT m.movement_id
          FROM movement m
          LEFT JOIN passengers p ON m.movement_id = p.movement_id
          GROUP BY m.movement_id
          HAVING COUNT(CASE WHEN p.booking_id IS NULL THEN 1 END) = 0
        ),
        moved_movements AS (
          DELETE FROM movement
          WHERE "return_time" < NOW()
          AND movement_id IN (SELECT movement_id FROM valid_movements)
          RETURNING *
        ),
        moved_passengers AS (
          DELETE FROM passengers
          WHERE movement_id IN (SELECT movement_id FROM moved_movements)
          RETURNING *
        ),
        insert_movements AS (
          INSERT INTO movement_logs (movement_id, pickup_location, pickup_time, return_time, car_number, driver, drop_location)
          SELECT movement_id, pickup_location, pickup_time, return_time, car_number, driver, drop_location
          FROM moved_movements
          RETURNING *
        )
        INSERT INTO passengers_logs (booking_id, movement_id, passenger_id, remark)
        SELECT booking_id, movement_id, passenger_id, remark
        FROM moved_passengers;
    `;

    const movedPassengersResult = await pool.query(query);
    console.log(`Moved ${movedPassengersResult.rowCount} passengers to passengers_logs table`);
  } catch (err) {
    console.error("Error moving expired bookings:", err);
    reportFailure("Moving ended stays to the logs", err);
  }
}

async function moveExpiredData() {
  try {
    const query = `
      WITH moved_movements AS (
        DELETE FROM movement
        WHERE "return_time" < NOW()
        RETURNING *
      ),
      moved_passengers AS (
        DELETE FROM passengers
        WHERE movement_id IN (SELECT movement_id FROM moved_movements)
        RETURNING *
      ),
      moved_external_passengers AS (
        DELETE FROM external_passenger
        WHERE movement_id IN (SELECT movement_id FROM moved_movements)
        RETURNING *
      ),
      insert_movements AS (
        INSERT INTO movement_logs (movement_id, pickup_location, pickup_time, return_time, car_number, driver, drop_location)
        SELECT movement_id, pickup_location, pickup_time, return_time, car_number, driver, drop_location
        FROM moved_movements
        RETURNING *
      ),
      insert_passengers AS (
        INSERT INTO passengers_logs (booking_id, movement_id, passenger_id, remark)
        SELECT booking_id, movement_id, passenger_id, remark
        FROM moved_passengers
        RETURNING *
      )
      INSERT INTO external_passenger_logs (company, phone, name, passenger_id, movement_id, rank)
      SELECT company, phone, name, passenger_id, movement_id, rank
      FROM moved_external_passengers;
    `;

    const result = await pool.query(query);
    console.log("Expired data moved to log tables");
  } catch (err) {
    console.error("Error moving expired data:", err);
    reportFailure("Moving ended trips to the logs", err);
  }
}
const moveExpiredAuditLogs = async () => {
  try {
    const query = `
      DELETE FROM audit_logs 
      WHERE time < NOW() - INTERVAL '15 days'
    `;
    const result = await pool.query(query);
    console.log(`Deleted ${result.rowCount} old audit log(s)`);
  } catch (error) {
    console.error("Error deleting old audit logs:", error);
    reportFailure("Deleting old audit logs", error);
  }
};

const s3 = new AWS.S3({
  region: process.env.AWS_REGION, // e.g., 'us-east-1'
  accessKeyId: process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
});

const transporter = nodemailer.createTransport({
  // service: "gmail", // You can use any email service
  host: "smtp.mailgun.org",
  port: 465,
  auth: {
    user: process.env.NODE_MAIL_USER,
    pass: process.env.NODEMAILER_PASSWORD,
  },
});

// A failed clean-up is emailed to the address in the server's settings. Without one it is only logged.
function reportFailure(job: string, reason: unknown) {
  const to = process.env.CLEANUP_ERROR_EMAIL;
  if (!to || process.env.TRIAL) {
    console.error(`${job} failed. No email sent${to ? "" : ", CLEANUP_ERROR_EMAIL is not set"}.`);
    return;
  }
  transporter.sendMail(
    {
      from: process.env.NODE_MAIL_FROM_EMAIL,
      to,
      subject: "Platform Anchorage: a clean-up failed",
      text: `${job} failed: ${reason}`,
    },
    (error) => {
      if (error) console.error("Error sending the clean-up email:", error);
    }
  );
}

const BUCKET_NAME = process.env.AWS_BUCKET_NAME;

async function deleteExpiredBookingDocuments() {
  try {
    // Calculate the date 15 days ago from today
    const fifteenDaysAgo = dayjs().subtract(15, "day").toDate();

    // SQL query to get expired bookings older than 15 days
    console.log("Deleting expired documents...");
    const res = await pool.query(
      `
          SELECT booking_id, document_url_back
          FROM public.bookings
          WHERE checkout < $1 AND document_url_back IS NOT NULL
          UNION
          SELECT booking_id, document_url_back
          FROM public.logs
          WHERE checkout < $1 AND document_url_back IS NOT NULL;
      `,
      [fifteenDaysAgo]
    );

    let count = 0;
    let failed = 0;
    for (const row of res.rows) {
      const { booking_id, document_url_back } = row;
      count++;

      if (document_url_back) {
        // Construct the S3 key from booking_id and document_url
        const s3Key = document_url_back.replace('https://platformanchoragectp.s3.amazonaws.com/', '');

        try {
          if (BUCKET_NAME) {
            await deleteS3Object(BUCKET_NAME, s3Key);
            await pool.query(`UPDATE public.bookings SET document_url_back = NULL WHERE booking_id = $1`, [booking_id]);
            await pool.query(`UPDATE public.logs SET document_url_back = NULL WHERE booking_id = $1`, [booking_id]);
          }
        } catch (s3Error) {
          console.error("An old ID photo could not be deleted:", s3Error);
          failed++;
        }
      }
    }
    console.log(`Old ID photos, back: ${count} due, ${failed} failed`);

    // SQL query to get expired bookings older than 15 days
    console.log("Deleting expired documents...");
    const res2 = await pool.query(
      `
          SELECT booking_id, document_url
          FROM public.bookings
          WHERE checkout < $1 AND document_url IS NOT NULL
          UNION
          SELECT booking_id, document_url
          FROM public.logs
          WHERE checkout < $1 AND document_url IS NOT NULL;
      `,
      [fifteenDaysAgo]
    );

    count = 0;
    const backFailed = failed;
    for (const row of res2.rows) {
      const { booking_id, document_url } = row;
      count++;

      if (document_url) {
        // Construct the S3 key from booking_id and document_url
        const s3Key = document_url.replace('https://platformanchoragectp.s3.amazonaws.com/', '');

        try {
          if (BUCKET_NAME) {
            await deleteS3Object(BUCKET_NAME, s3Key);
            await pool.query(`UPDATE public.bookings SET document_url = NULL WHERE booking_id = $1`, [booking_id]);
            await pool.query(`UPDATE public.logs SET document_url = NULL WHERE booking_id = $1`, [booking_id]);
          }
        } catch (s3Error) {
          console.error("An old ID photo could not be deleted:", s3Error);
          failed++;
        }
      }
    }
    console.log(`Old ID photos, front: ${count} due, ${failed - backFailed} failed`);
    if (failed > 0) reportFailure("Deleting old ID photos", `${failed} could not be deleted, the server log says why.`);
  } catch (dbError) {
    console.error("Database query failed:", dbError);
    reportFailure("Deleting old ID photos", dbError);
  }
}

cron.schedule("0 12 * * *", deleteExpiredBookingDocuments);

function deleteS3Object(bucket: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    s3.deleteObject({ Bucket: bucket, Key: key }, (err, data) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

// At the same time as the documents above: the photos that no booking knows about.
cron.schedule("0 12 * * *", async () => {
  const job = "Deleting old photos from check-in";
  try {
    const failed = await deleteOldPhotos((name) => deleteS3Object(BUCKET_NAME as string, name));
    if (failed > 0) reportFailure(job, `${failed} could not be deleted, the server log says why. The next run tries again.`);
  } catch (error) {
    console.error(`${job}:`, error);
    reportFailure(job, error);
  }
});

// Schedule the job to run at 12:00 AM every day
cron.schedule("0 0 * * *", () => {
  console.log("Moving expired booking and movements to logs...");
  moveExpiredBookings();
});

// Schedule the job to run at 12:00 AM every 5 days
cron.schedule("0 0 */5 * *", () => {
  console.log("Moving all movements to logs...");
  moveExpiredData();
});

// Schedule the job to run at 12:00 AM every 2 months
cron.schedule("0 0 * * *", () => {
  console.log("Deleting logs..");
  moveExpiredAuditLogs();
});
app.get("/", (req: Request, res: Response) => {
  res.send("Server is running");
});
