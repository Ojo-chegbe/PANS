import { coursePlaybackAccess } from "@/lib/access";
import { r2 } from "@/lib/video-uploads";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getCMS, getSession } from "@/lib/payload";

export async function GET(request: Request) {
  const id = Number(new URL(request.url).searchParams.get("id"));
  const user = await getSession();
  if (!user || !Number.isSafeInteger(id) || id < 1)
    return new Response(null, { status: 404 });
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
    select: { filename: true },
    user,
    overrideAccess: false,
  });
  const filename = docs[0]?.filename;
  if (
    !filename ||
    !/^web-design-[1-8]-[a-z0-9]+-[a-f0-9]{8}\.mp4$/.test(filename)
  )
    return new Response(null, { status: 404 });
  const env = process.env;
  const storage = r2();
  const result = await storage.send(
    new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: "captions/" + filename + ".vtt",
    }),
  );
  return new Response(await result.Body?.transformToString(), {
    headers: {
      "Content-Type": "text/vtt; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
