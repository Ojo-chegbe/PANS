import { protectedCourseFilenames } from "./course-qualities";
import type { Access, FieldAccess, PayloadRequest, Where } from "payload";
import { isStaff, isAdmin, relationID, published, type Actor } from "./domain";
export const staff: Access = ({ req }) => isStaff(req.user as Actor | null);
export const administrator: Access = ({ req }) =>
  isAdmin(req.user as Actor | null);
export const adminField: FieldAccess = ({ req }) =>
  isAdmin(req.user as Actor | null);
export const staffField: FieldAccess = ({ req }) =>
  isStaff(req.user as Actor | null);
export const nobody: Access = () => false;
export const ownerOrStaff: Access = ({ req }) =>
  isStaff(req.user as Actor | null)
    ? true
    : req.user
      ? { owner: { equals: req.user.id } }
      : false;
export const selfOrStaff: Access = ({ req }) =>
  isStaff(req.user as Actor | null)
    ? true
    : req.user
      ? { id: { equals: req.user.id } }
      : false;
export const publishedOrOwner: Access = ({ req }) => {
  if (isStaff(req.user as Actor | null)) return true;
  return req.user
    ? ({ or: [published, { owner: { equals: req.user.id } }] } as Where)
    : (published as Where);
};
export const submitter: Access = ({ req }) =>
  isStaff(req.user as Actor | null) ||
  Boolean((req.user as Actor | null)?.roles?.includes("contributor"));
export const editableByOwner: Access = ({ req }) =>
  isStaff(req.user as Actor | null)
    ? true
    : req.user
      ? ({
          and: [
            { owner: { equals: req.user.id } },
            { reviewStatus: { in: ["draft", "changes-requested"] } },
          ],
        } as Where)
      : false;
export const mentorRequests: Access = ({ req }) =>
  isStaff(req.user as Actor | null)
    ? true
    : req.user
      ? ({
          or: [
            { owner: { equals: req.user.id } },
            { assignedMentor: { equals: req.user.id } },
          ],
        } as Where)
      : false;
// The same Payload request is passed through the outline, lesson and its files.
// Never retain permissions across requests or share a result between principals.
async function readGrants(req: PayloadRequest) {
  return req.payload.find({
    collection: "entitlements",
    where: {
      and: [{ owner: { equals: req.user!.id } }, { active: { equals: true } }],
    },
    limit: 500,
    pagination: false,
    depth: 0,
    overrideAccess: true,
    req,
    select: { course: true, files: true, key: true },
  });
}
const reads = new WeakMap<
  object,
  { owner: number; result: ReturnType<typeof readGrants> }
>();
export function activeGrants(req: PayloadRequest) {
  const owner = req.user!.id;
  // Payload clones requests during permission checks. Only a server-created
  // per-operation object is shared across these clones.
  const scope = req.context?.learningGrantScope;
  const key = scope && typeof scope === "object" ? scope : req;
  const existing = reads.get(key);
  if (existing?.owner === owner) return existing.result;
  const result = readGrants(req);
  reads.set(key, { owner, result });
  return result;
}
const filePolicy: Access = async ({ req }) => {
  if (isStaff(req.user as Actor | null)) return true;
  if (!req.user) return false;
  const grants = await activeGrants(req);
  const files = grants.docs.flatMap((grant) =>
    ((grant.files as unknown[]) || []).map(relationID).filter(Boolean),
  );
  // Only skip the broader published-lesson lookup if every requested
  // file is already on the active grant. Still return a restricted policy.
  const requested = req.context?.requestedCourseFiles;
  if (
    Array.isArray(requested) &&
    requested.length > 0 &&
    requested.every((id) => typeof id === "number" && files.includes(id))
  ) {
    return { id: { in: requested } } as Where;
  }
  const courseIDs = grants.docs
    .map((grant) => relationID(grant.course))
    .filter(Boolean);
  if (courseIDs.length) {
    const lessons = await req.payload.find({
      collection: "lessons",
      where: {
        and: [
          { course: { in: courseIDs } },
          { _status: { equals: "published" } },
        ],
      },
      limit: 1000,
      pagination: false,
      select: { attachments: true, videoFile: true },
      depth: 0,
      overrideAccess: true,
      req,
    });
    for (const lesson of lessons.docs) {
      for (const attachment of lesson.attachments || []) {
        const id = relationID(attachment.file);
        if (id) files.push(id);
      }
      const video = relationID(lesson.videoFile);
      if (video) files.push(video);
    }
  }
  return {
    or: [
      { owner: { equals: req.user.id } },
      { visibility: { equals: "members" } },
      { id: { in: files } },
    ],
  } as Where;
};

export const coursePlaybackAccess = Symbol("coursePlaybackAccess");
export const privateFiles: Access = async (args) => {
  const policy = await filePolicy(args);
  if (
    typeof policy === "boolean" ||
    args.req.context?.coursePlaybackAccess === coursePlaybackAccess
  )
    return policy;
  return {
    and: [policy, { filename: { not_in: protectedCourseFilenames } }],
  } as Where;
};
