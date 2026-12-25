import { z } from "zod";
import {
  createLocalReq,
  type Payload,
  type TypedUser,
  type PayloadRequest,
} from "payload";
import { DomainError, isStaff, relationID } from "../lib/domain";
import { activeGrants } from "../lib/access";
import { transaction } from "../lib/transactions";
import { weeks, questionsPerWeek } from "../lib/web-design";
import { checks } from "../lib/web-design-checks";

export type LearnerSnapshot = {
  positions: Record<string, number>;
  last?: number;
  done: number[];
  tasks: Record<string, boolean>;
  scores: Record<string, number>;
  answers: Record<string, number[]>;
  submitted: Record<string, boolean>;
  latest: Record<string, number>;
  counts: Record<string, number>;
  dates: Record<string, string>;
};
export function initialState(): LearnerSnapshot {
  return {
    positions: {},
    tasks: {},
    done: [],
    scores: {},
    answers: {},
    submitted: {},
    latest: {},
    counts: {},
    dates: {},
  };
}
const choice = z.number().int().min(0).max(2);
const changes = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("video"),
    seconds: z.number().int().min(0).max(86400),
  }),
  z.strictObject({ type: z.literal("completion"), value: z.boolean() }),
  z.strictObject({
    type: z.literal("task"),
    index: z.number().int().min(0).max(10),
    value: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("quiz"),
    answers: z.array(choice).length(questionsPerWeek),
    token: z.uuid(),
    imported: z.boolean().optional(),
  }),
]);
export const learningInput = z.strictObject({
  viewer: z.number().int().positive(),
  lesson: z.number().int().positive(),
  preview: z.boolean(),
  change: changes,
});
export type LearningChange = z.infer<typeof changes>;
export function grade(week: number, answers: number[]) {
  const qs = checks[week - 1];
  if (
    !qs ||
    answers.length !== qs.length ||
    !answers.every((a) => Number.isInteger(a) && a >= 0 && a <= 2)
  )
    throw new DomainError("Answer all ten questions.");
  return qs.reduce((sum, q, i) => sum + Number(q[4] === answers[i]), 0);
}
const stateKey = (course: number, owner: number, preview: boolean) =>
  [course, owner, preview ? "preview" : "student"].join(":");
async function record(
  payload: Payload,
  course: number,
  owner: number,
  preview: boolean,
  req?: PayloadRequest,
) {
  return (
    await payload.find({
      collection: "learning-state",
      select: { snapshot: true },
      where: {
        and: [
          { key: { equals: stateKey(course, owner, preview) } },
          { owner: { equals: owner } },
          { course: { equals: course } },
          { preview: { equals: preview } },
        ],
      },
      depth: 0,
      pagination: false,
      limit: 1,
      overrideAccess: true,
      req,
    })
  ).docs[0];
}
export async function readState(
  payload: Payload,
  course: number,
  owner: number,
  preview: boolean,
) {
  const row = await record(payload, course, owner, preview);
  return { ...initialState(), ...(row?.snapshot as Partial<LearnerSnapshot>) };
}
export async function saveLearning(
  payload: Payload,
  user: TypedUser,
  raw: unknown,
) {
  const { viewer, lesson, preview, change } = learningInput.parse(raw);
  if (viewer !== user.id)
    throw new DomainError("Account changed. Reload this lesson.", 403);
  const readReq = await createLocalReq(
    { user, context: { learningGrantScope: {} } },
    payload,
  );
  const [courseResult, grants] = await Promise.all([
    payload.find({
      collection: "courses",
      where: { slug: { equals: "web-design" } },
      depth: 0,
      limit: 1,
      pagination: false,
      overrideAccess: false,
      select: { slug: true },
    }),
    activeGrants(readReq),
  ]);
  const course = courseResult.docs[0]?.id;
  const courseGrants = grants.docs.filter(
    (g) => relationID(g.course) === course,
  );
  const pass = "course-preview:" + course + ":" + viewer;
  if (
    !course ||
    !(preview
      ? isStaff(user) || courseGrants.some((g) => g.key === pass)
      : courseGrants.some((g) => g.key !== pass))
  )
    throw new DomainError("Course access required.", 403);
  const row = await payload.findByID({
    collection: "lessons",
    id: lesson,
    req: readReq,
    user,
    draft: preview,
    overrideAccess: false,
    disableErrors: true,
    depth: 0,
    select: {
      course: true,
      position: true,
      module: true,
      _status: true,
      reviewStatus: true,
    },
  });
  if (
    !row ||
    relationID(row.course) !== course ||
    (!preview &&
      (row._status !== "published" || row.reviewStatus !== "approved"))
  )
    throw new DomainError("Lesson unavailable.", 403);
  const week = Number(row.module?.match(/Week (\d+)/)?.[1]);
  const info = weeks[week - 1];
  if (!info) throw new DomainError("Invalid section.");
  if (
    (change.type === "quiz" || change.type === "task") &&
    row.position !== weeks.slice(0, week).reduce((n, w) => n + w.count, 0)
  )
    throw new DomainError("Use the assessment at the end of the week.");
  const key = stateKey(course, viewer, preview);
  return transaction(payload, "learning:" + key, async (req) => {
    const old = await record(payload, course, viewer, preview, req);
    const state = {
      ...initialState(),
      ...(old?.snapshot as Partial<LearnerSnapshot>),
    };
    let attemptScore: number | undefined;
    if (change.type === "quiz") {
      const attemptKey =
        key + ":" + week + ":" + (change.imported ? "original" : change.token);
      const previous = (
        await payload.find({
          collection: "assessment-attempts",
          select: { answers: true, score: true },
          req,
          depth: 0,
          limit: 1,
          pagination: false,
          overrideAccess: true,
          where: { key: { equals: attemptKey } },
        })
      ).docs[0];
      if (previous) {
        if (JSON.stringify(previous.answers) !== JSON.stringify(change.answers))
          throw new DomainError(
            "The previous submission has already been saved.",
            409,
          );
        return {
          score: previous.score,
          best: state.scores[week],
          feedback: checks[week - 1],
          count: state.counts[week],
        };
      }
      if (change.imported && state.counts[week])
        throw new DomainError(
          "An account result already exists. Reload this lesson.",
          409,
        );
      attemptScore = grade(week, change.answers);
      const attempt = await payload.create({
        collection: "assessment-attempts",
        req,
        overrideAccess: true,
        depth: 0,
        data: {
          owner: viewer,
          course,
          preview,
          key: attemptKey,
          week,
          score: attemptScore,
          total: questionsPerWeek,
          answers: change.answers,
          imported: !!change.imported,
        },
      });
      state.scores[week] = Math.max(state.scores[week] ?? 0, attemptScore);
      state.latest[week] = attemptScore;
      state.dates[week] = attempt.createdAt;
      state.counts[week] = (state.counts[week] || 0) + 1;
      state.submitted[week] = true;
      state.answers[week] = change.answers;
    } else if (change.type === "video") {
      state.last = lesson;
      state.positions[lesson] = change.seconds;
    } else if (change.type === "task") {
      if (!info.steps[change.index])
        throw new DomainError("Invalid checklist item.");
      state.tasks[week + "-" + change.index] = change.value;
    } else {
      if (!preview)
        throw new DomainError("Use lesson completion for published lessons.");
      state.done = Array.from(
        new Set(
          state.done
            .filter((n) => n !== lesson)
            .concat(change.value ? [lesson] : []),
        ),
      );
    }
    const data = { key, owner: viewer, course, preview, snapshot: state };
    if (old)
      await payload.update({
        collection: "learning-state",
        id: old.id,
        req,
        depth: 0,
        overrideAccess: true,
        data: { snapshot: state },
      });
    else
      await payload.create({
        collection: "learning-state",
        req,
        depth: 0,
        overrideAccess: true,
        data,
      });
    return change.type === "quiz"
      ? {
          score: attemptScore,
          best: state.scores[week],
          feedback: checks[week - 1],
          count: state.counts[week],
        }
      : { saved: true };
  });
}
