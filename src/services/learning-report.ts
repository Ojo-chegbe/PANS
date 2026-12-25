import type { Payload, TypedUser } from "payload";
import { isStaff, DomainError, relationID } from "../lib/domain";

import type { LearnerSnapshot } from "./learning";
export type StudentRow = {
  id: number;
  name: string;
  email: string;
  completed: number;
  tasks: number;
  last: string;
  updated: string;
  best: Record<string, number>;
  latest: Record<string, number>;
  attempts: Record<string, number>;
  dates: Record<string, string>;
};
export async function learningReport(
  db: Payload,
  user: TypedUser,
  preview: boolean,
) {
  if (!isStaff(user)) throw new DomainError("Staff only.", 403);
  const access = {
    user,
    overrideAccess: false,
    depth: 0,
    pagination: false,
  } as const;
  const course = (
    await db.find({
      ...access,
      collection: "courses",
      select: { slug: true },
      pagination: false,
      where: { slug: { equals: "web-design" } },
      limit: 1,
    })
  ).docs[0];
  if (!course) return [];
  const scope = { course: { equals: course.id } };
  const [grants, snapshots, progress, lessons] = await Promise.all([
    db.find({
      ...access,
      collection: "entitlements",
      where: { and: [scope, { active: { equals: true } }] },
      limit: 0,
      select: { key: true, owner: true },
    }),
    db.find({
      ...access,
      collection: "learning-state",
      select: { owner: true, snapshot: true, updatedAt: true },
      where: { and: [scope, { preview: { equals: preview } }] },
      limit: 0,
    }),
    preview
      ? { docs: [] }
      : db.find({
          ...access,
          collection: "progress",
          where: scope,
          limit: 0,
          select: { owner: true, lesson: true, completedAt: true },
        }),
    db.find({
      ...access,
      collection: "lessons",
      where: scope,
      draft: preview,
      limit: 0,
      select: { title: true },
    }),
  ]);
  const roster = new Set<number>();
  for (const grant of grants.docs) {
    const id = relationID(grant.owner);
    if (
      id &&
      preview === (grant.key === "course-preview:" + course.id + ":" + id)
    )
      roster.add(id);
  }
  const records = new Map<number, { data: LearnerSnapshot; date: string }>();
  for (const snap of snapshots.docs) {
    const id = relationID(snap.owner);
    if (!id) continue;
    roster.add(id);
    records.set(id, {
      data: snap.snapshot as LearnerSnapshot,
      date: snap.updatedAt,
    });
  }
  const completed = new Map<number, Set<number>>();
  const update = new Map<number, string>();
  for (const r of progress.docs) {
    const id = relationID(r.owner),
      lesson = relationID(r.lesson);
    if (!id || !lesson) continue;
    roster.add(id);
    const set = completed.get(id) || new Set<number>();
    set.add(lesson);
    completed.set(id, set);
    if (r.completedAt > (update.get(id) || "")) update.set(id, r.completedAt);
  }
  if (!roster.size) return [];
  const users = await db.find({
    ...access,
    collection: "users",
    where: { id: { in: Array.from(roster) } },
    select: { name: true, email: true },
    limit: 0,
  });
  const titles = new Map(lessons.docs.map((l) => [l.id, l.title]));
  return users.docs
    .map<StudentRow>((u) => {
      const record = records.get(u.id),
        s = record?.data;
      const done = preview
        ? new Set(s?.done || [])
        : completed.get(u.id) || new Set<number>();
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        completed: Array.from(done).filter((n) => titles.has(n)).length,
        tasks: Object.values(s?.tasks || {}).filter(Boolean).length,
        last: s?.last ? titles.get(s.last) || "" : "",
        updated: [record?.date || "", update.get(u.id) || ""].sort()[1],
        best: s?.scores || {},
        latest: s?.latest || {},
        attempts: s?.counts || {},
        dates: s?.dates || {},
      };
    })
    .sort(
      (a, b) =>
        b.updated.localeCompare(a.updated) || a.name.localeCompare(b.name),
    );
}
export async function history(
  db: Payload,
  user: TypedUser,
  owner: number,
  preview: boolean,
  page: number,
) {
  if (!isStaff(user)) throw new DomainError("Staff only.", 403);
  const course = (
    await db.find({
      collection: "courses",
      select: { slug: true },
      pagination: false,
      where: { slug: { equals: "web-design" } },
      depth: 0,
      limit: 1,
      overrideAccess: false,
      user,
    })
  ).docs[0];
  if (!course) throw new DomainError("Course not found.", 404);
  const result = await db.find({
    collection: "assessment-attempts",
    where: {
      and: [
        { owner: { equals: owner } },
        { course: { equals: course.id } },
        { preview: { equals: preview } },
      ],
    },
    depth: 0,
    limit: 20,
    page,
    sort: "-createdAt",
    user,
    overrideAccess: false,
    select: {
      week: true,
      score: true,
      total: true,
      createdAt: true,
      imported: true,
    },
  });
  return { docs: result.docs, more: result.hasNextPage };
}
