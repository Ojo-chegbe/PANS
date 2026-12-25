import { test } from "node:test";
import assert from "node:assert/strict";
import type { PayloadRequest } from "payload";
import {
  coursePlaybackAccess,
  activeGrants,
  privateFiles,
} from "../src/lib/access";
import { initialPlaybackURL } from "../src/lib/video-uploads";
import type { File } from "../src/payload-types";

test("lesson and file checks share a read only for the same request and owner", async () => {
  let reads = 0;
  const request = (id: number) =>
    ({
      user: { id, roles: ["student"] },
      payload: {
        find: async ({ where }: any) => {
          reads++;
          return { docs: [{ files: [where.and[0].owner.equals + 100] }] };
        },
      },
    }) as unknown as PayloadRequest;
  const req = request(11);
  const [a, b] = await Promise.all([activeGrants(req), activeGrants(req)]);
  assert.equal(a, b);
  const policy = await privateFiles({ req });
  assert.deepEqual((policy as any).and[0].or[2], { id: { in: [111] } });
  assert.equal((policy as any).and[1].filename.not_in.length, 40);
  assert.equal(reads, 1);
  await activeGrants(request(11));
  assert.equal(reads, 2);
  req.user = request(12).user;
  const next = await privateFiles({ req });
  assert.deepEqual((next as any).and[0].or[2], { id: { in: [112] } });
  assert.equal(reads, 3);
  req.user = null;
  assert.equal(await privateFiles({ req }), false);
  assert.equal(reads, 3);
});
test("playback falls back for unpopulated, unrelated or malformed files", async () => {
  const file = {
    mimeType: "video/mp4",
    filename: "lesson.mp4",
    prefix: "files",
    _objectKey: "a".repeat(32),
  };
  for (const candidate of [
    3,
    { ...file, mimeType: "application/pdf" },
    { ...file, prefix: "media" },
    { ...file, filename: "../other.mp4" },
    { ...file, _objectKey: "other" },
  ]) {
    assert.equal(await initialPlaybackURL(candidate as File), undefined);
  }
});

test("permission clones share grants only within a single lesson operation", async () => {
  let reads = 0;
  const req = {
    context: { learningGrantScope: {} },
    user: { id: 4 },
    payload: {
      find: async () => {
        reads++;
        return { docs: [] };
      },
    },
  } as unknown as PayloadRequest;
  await Promise.all([
    activeGrants(req),
    activeGrants({ ...req, context: { ...req.context } } as PayloadRequest),
  ]);
  assert.equal(reads, 1);
  await activeGrants({
    ...req,
    context: { learningGrantScope: {} },
  } as PayloadRequest);
  await activeGrants({ ...req, user: { id: 5 } } as unknown as PayloadRequest);
  assert.equal(reads, 3);
});

test("file reads skip the membership scan only for directly granted IDs", async () => {
  let scans = 0;
  const req = {
    context: { coursePlaybackAccess, requestedCourseFiles: [12] },
    user: { id: 5, roles: ["student"] },
    payload: {
      find: async ({ collection }: any) => {
        if (collection === "entitlements")
          return { docs: [{ files: [12], course: 1 }] };
        scans++;
        return { docs: [] };
      },
    },
  } as unknown as PayloadRequest;
  assert.deepEqual(await privateFiles({ req }), { id: { in: [12] } });
  assert.equal(scans, 0);
  req.context.requestedCourseFiles = [12, 13];
  const policy = await privateFiles({ req });
  assert.equal(scans, 1);
  assert.deepEqual((policy as any).or[2], { id: { in: [12] } });
});

test("alternate video sizes are tied to one specific upload", async () => {
  const { courseQualities } = await import("../src/lib/course-qualities");
  assert.deepEqual(courseQualities("web-design-3-6-c3534abf.mp4"), [720, 1080]);
  assert.deepEqual(courseQualities("web-design-3-6-01234567.mp4"), []);
  assert.deepEqual(courseQualities("__proto__"), []);
  assert.deepEqual(courseQualities("web-design-1-1-bfe26ff6.mp4"), [720]);
  assert.deepEqual(courseQualities("web-design-2-1-9c6a4879.mp4"), [540]);
  assert.deepEqual(courseQualities("web-design-4-2-d9a67444.mp4"), [540]);
  assert.deepEqual(courseQualities("web-design-5-2-688a5cbd.mp4"), [540, 720]);
  assert.deepEqual(courseQualities(undefined), []);
});
test("unsupported sizes cannot produce alternate playback links", async () => {
  const original = {
    mimeType: "video/mp4",
    filename: "web-design-1-1-bfe26ff6.mp4",
    prefix: "files",
    _objectKey: "a".repeat(32),
  } as File;
  assert.equal(await initialPlaybackURL(original, 1080), undefined);
  assert.equal(
    await initialPlaybackURL({ ...original, filename: "other.mp4" }, 720),
    undefined,
  );
});

test("all course videos expose only fixed HLS playlists", async () => {
  const { protectedCourseFilenames, courseQualities } =
    await import("../src/lib/course-qualities");
  const { courseSources } = await import("../src/lib/video-uploads");
  for (const filename of protectedCourseFilenames) {
    const media = {
      filename,
      id: 42,
      prefix: "files",
      mimeType: "video/mp4",
      _objectKey: "a".repeat(32),
    } as File;
    assert.equal(await initialPlaybackURL(media), undefined);
    const result = await courseSources(media);
    assert.equal(result.encrypted, true);
    assert.deepEqual(
      result.qualities?.map((q) => q.url),
      [...courseQualities(filename), "original"].map(
        (q) => "/api/course-stream/42/" + q + "/index.m3u8",
      ),
    );
    assert.equal(result.source, result.qualities?.[0].url);
  }
});
