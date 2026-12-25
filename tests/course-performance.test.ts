import { test } from "node:test";
import assert from "node:assert/strict";
import type { PayloadRequest } from "payload";
import { activeGrants, privateFiles } from "../src/lib/access";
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
  assert.deepEqual((policy as any).or[2], { id: { in: [111] } });
  assert.equal(reads, 1);
  await activeGrants(request(11));
  assert.equal(reads, 2);
  req.user = request(12).user;
  const next = await privateFiles({ req });
  assert.deepEqual((next as any).or[2], { id: { in: [112] } });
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
