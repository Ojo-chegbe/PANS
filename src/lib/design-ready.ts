import type { Payload, PayloadRequest } from "payload";
import { weeks } from "./web-design";
import { protectedCourseFilenames } from "./course-qualities";

export function completeDesignOutline(
  lessons: { position?: number | null; videoFile?: unknown }[],
) {
  const count = weeks.reduce((sum, w) => sum + w.count, 0);
  return (
    lessons.length === count &&
    lessons.every(
      (l, i) =>
        l.position === i + 1 &&
        Number.isSafeInteger(l.videoFile) &&
        Number(l.videoFile) > 0,
    ) &&
    new Set(lessons.map((l) => l.videoFile)).size === count
  );
}
export async function designReady(
  db: Payload,
  course: number,
  req?: PayloadRequest,
) {
  const { docs } = await db.find({
    collection: "lessons",
    where: {
      and: [
        { course: { equals: course } },
        { _status: { equals: "published" } },
        { reviewStatus: { equals: "approved" } },
      ],
    },
    sort: "position",
    limit: 100,
    pagination: false,
    depth: 0,
    select: { position: true, videoFile: true },
    overrideAccess: true,
    req,
  });
  if (!completeDesignOutline(docs)) return false;
  const files = await db.find({
    collection: "files",
    where: { id: { in: docs.map((l) => l.videoFile as number) } },
    limit: 100,
    pagination: false,
    depth: 0,
    select: { filename: true },
    overrideAccess: true,
    req,
  });
  const names = new Set(files.docs.map((f) => f.filename));
  return (
    names.size === docs.length &&
    protectedCourseFilenames.every((name) => names.has(name))
  );
}
