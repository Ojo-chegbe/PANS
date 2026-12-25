import { readFile, writeFile, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { validateMp4 } from "../src/lib/mp4-validation.ts";
process.loadEnvFile(".env.local");
const e = process.env,
  Bucket = e.S3_BUCKET;
if (!e.S3_ENDPOINT || !Bucket || !process.argv[2])
  throw Error("Supply the course directory and configure storage");
const root = await realpath(process.argv[2]);
const player = await readFile(path.join(root, "Lesson player.html"), "utf8");
const lessons = JSON.parse(
  player.split("const data=")[1].split("],g=")[0] + "]",
);
if (lessons.length !== 40) throw Error("Expected 40 lessons");
const s3 = new S3Client({
  region: e.S3_REGION || "auto",
  endpoint: e.S3_ENDPOINT,
  forcePathStyle: true,
  credentials: {
    accessKeyId: e.S3_ACCESS_KEY_ID,
    secretAccessKey: e.S3_SECRET_ACCESS_KEY,
  },
  requestChecksumCalculation: "WHEN_REQUIRED",
  maxAttempts: 4,
});
async function put(Key, Body, ContentType) {
  const sha = createHash("sha256").update(Body).digest("hex");
  const head = () => s3.send(new HeadObjectCommand({ Bucket, Key }));
  let h;
  try {
    h = await head();
  } catch (err) {
    if (err.$metadata?.httpStatusCode !== 404) throw err;
  }
  if (!h) {
    await s3.send(
      new PutObjectCommand({
        Bucket,
        Key,
        Body,
        ContentType,
        ContentMD5: createHash("md5").update(Body).digest("base64"),
        Metadata: { sha },
        IfNoneMatch: "*",
      }),
    );
    h = await head();
  }
  if (h.ContentLength !== Body.length || h.Metadata?.sha !== sha)
    throw Error("Storage mismatch " + Key);
}
let index = 0;
async function run() {
  while (index < lessons.length) {
    const i = index++,
      { url, title, k, d } = lessons[i],
      p = await realpath(path.resolve(root, decodeURIComponent(url)));
    if (!p.startsWith(root + path.sep) || !p.endsWith(".mp4"))
      throw Error("Unexpected source");
    const body = await readFile(p),
      vtt = await readFile(p.slice(0, -4) + ".vtt");
    if (!vtt.toString().startsWith("WEBVTT")) throw Error("Missing subtitles");
    await validateMp4(body.length, async (a, b) => body.subarray(a, b + 1));
    const id = createHash("sha256")
      .update(body)
      .update(vtt)
      .digest("hex")
      .slice(0, 32);
    const filename =
      "web-design-" +
      k.toLowerCase().replace(".", "-") +
      "-" +
      id.slice(0, 8) +
      ".mp4";
    await put("files/" + id + "/" + filename, body, "video/mp4");
    await put("captions/" + filename + ".vtt", vtt, "text/vtt; charset=utf-8");
    await writeFile(
      ".data/web-design-" + (i + 1) + ".json",
      JSON.stringify({
        id,
        filename,
        size: body.length,
        title,
        k,
        d,
        position: i + 1,
      }),
    );
    console.log("Verified", k, body.length);
  }
}
await Promise.all([run(), run(), run()]);
