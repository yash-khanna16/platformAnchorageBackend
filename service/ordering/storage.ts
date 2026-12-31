// The storage of ID photos. Nobody can open a file there without a link that we sign.
import AWS from "aws-sdk";

const storage = new AWS.S3({
  region: process.env.AWS_REGION,
  accessKeyId: process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  // Somebody waits for the answer, and whatever comes from WhatsApp next waits too.
  maxRetries: 1,
  httpOptions: { connectTimeout: 5 * 1000, timeout: 20 * 1000 },
});

export const keepFile = (name: string, file: Buffer, type: string) =>
  storage.putObject({ Bucket: process.env.AWS_BUCKET_NAME as string, Key: name, Body: file, ContentType: type }).promise();
