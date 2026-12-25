import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getCMS, getSession } from "@/lib/payload";
import { coursePlaybackAccess } from "@/lib/access";
import { courseQualities } from "@/lib/course-qualities";
import { r2 } from "@/lib/video-uploads";

type Index = { uid: string; key: string; entries: [number, number, number][] };
// Cache immutable packaging metadata only. Recheck entitlement on every request.
const indexes = new Map<string, Index>();
async function indexFor(prefix: string) {
  const cached = indexes.get(prefix);
  if (cached) return cached;
  const result = await r2().send(
    new GetObjectCommand({
      Bucket: process.env.S3_BUCKET,
      Key: prefix + ".json",
    }),
  );
  const data: Index = JSON.parse(await result.Body!.transformToString());
  if (
    !/^[a-f0-9]{24}$/.test(data.uid) ||
    Buffer.from(data.key, "base64").length !== 16 ||
    !data.entries.length ||
    !data.entries.every(
      ([duration, start, length]) =>
        Number.isFinite(duration) &&
        duration > 0 &&
        Number.isSafeInteger(start) &&
        start >= 0 &&
        Number.isSafeInteger(length) &&
        length > 0 &&
        length % 16 === 0,
    )
  )
    throw Error("Invalid course package");
  if (indexes.size >= 128) indexes.clear();
  indexes.set(prefix, data);
  return data;
}
const headers = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-PANS-Playback": "hls-v1",
};
const fail = (status = 404) => new Response(null, { status, headers });
export async function GET(
  request: Request,
  {
    params,
  }: { params: Promise<{ file: string; level: string; part: string }> },
) {
  const { file, level, part } = await params;
  const id = Number(file);
  if (request.headers.get("sec-fetch-site") === "cross-site") return fail(403);
  if (
    !/^[1-9]\d{0,9}$/.test(file) ||
    id > 2147483647 ||
    !/^(original|540|720|1080)$/.test(level) ||
    !/^(index\.m3u8|key\.bin|\d{1,5}\.ts)$/.test(part)
  )
    return fail();
  const user = await getSession();
  if (!user) return fail(401);
  const payload = await getCMS();
  const { docs } = await payload.find({
    collection: "files",
    context: {
      learningGrantScope: {},
      coursePlaybackAccess,
      requestedCourseFiles: [id],
    },
    where: { id: { equals: id } },
    depth: 0,
    limit: 1,
    pagination: false,
    user,
    overrideAccess: false,
  });
  const media = docs[0];
  const levels = courseQualities(media?.filename);
  if (
    !levels.length ||
    !media?._objectKey ||
    !/^[a-f0-9-]{32,36}$/i.test(media._objectKey) ||
    media.prefix !== "files" ||
    media.mimeType !== "video/mp4" ||
    (level !== "original" && !levels.some((h) => String(h) === level))
  )
    return fail();
  const prefix = "course-hls/v1/" + media._objectKey + "/" + level;
  try {
    const { uid, key, entries } = await indexFor(prefix);
    if (part === "index.m3u8") {
      // A single VOD media playlist. The media sequence supplies the AES IV.
      const playlist = [
        "#EXTM3U",
        "#EXT-X-VERSION:3",
        "#EXT-X-TARGETDURATION:" +
          Math.ceil(Math.max(...entries.map((e) => e[0]))),
        "#EXT-X-MEDIA-SEQUENCE:0",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
        ...entries.flatMap(([duration], i) => [
          "#EXTINF:" + duration + ",",
          i + ".ts",
        ]),
        "#EXT-X-ENDLIST",
        "",
      ].join("\n");
      return new Response(playlist, {
        headers: {
          ...headers,
          "Content-Type": "application/vnd.apple.mpegurl",
        },
      });
    }
    if (part === "key.bin")
      return new Response(new Uint8Array(Buffer.from(key, "base64")), {
        headers: { ...headers, "Content-Type": "application/octet-stream" },
      });
    const entry = entries[parseInt(part, 10)];
    if (!entry) return fail();
    const [, start, length] = entry;
    const result = await r2().send(
      new GetObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: prefix + "-" + uid + ".bin",
        Range: "bytes=" + start + "-" + (start + length - 1),
      }),
      { abortSignal: request.signal },
    );
    if (
      !result.Body ||
      result.$metadata.httpStatusCode !== 206 ||
      result.ContentLength !== length
    )
      return fail(502);
    return new Response(result.Body.transformToWebStream(), {
      headers: {
        ...headers,
        "Content-Type": "video/mp2t",
        "Content-Length": String(length),
      },
    });
  } catch {
    return fail(503);
  }
}
