"use client";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { weeks, durations, questionsPerWeek } from "@/lib/web-design";
import type { Question } from "@/lib/web-design-checks";
import { LessonPending } from "./LessonPending";
type Row = { id: number; title: string; module?: string | null };
import type { LearningChange, LearnerSnapshot } from "@/services/learning";
const clean = (r: Row) => r.title.split(" · ").at(-1);
const number = (r: Row) => r.title.split(" · ")[0];
const weekOf = (r: Row) => Number(r.module?.match(/Week (\d+)/)?.[1]);
export function CourseRoom({
  rows,
  id,
  viewer,
  preview,
  completed,
  video,
  downloads,
  body,
  complete,
  questions: initialQuestions,
  snapshot,
}: {
  rows: Row[];
  id: number;
  viewer: number;
  preview: boolean;
  completed: number[];
  video: ReactNode;
  downloads: ReactNode;
  body: ReactNode;
  complete: ReactNode;
  questions?: Question[];
  snapshot: LearnerSnapshot;
}) {
  const item = rows.find((r) => r.id === id)!;
  const week = weekOf(item),
    info = weeks[week - 1],
    pos = rows.indexOf(item);
  const group = rows.filter((r) => weekOf(r) === week);
  const last = group.at(-1)!.id === id;
  const key = "pans:design:v1:" + viewer + (preview ? ":review" : "");
  const [questions, feedback] = useState(initialQuestions);
  const [state, set] = useState<LearnerSnapshot>(snapshot);
  const [legacy, offer] = useState<number[]>();
  const [busy, saving] = useState(false);
  const [error, fail] = useState("");
  const [synced, status] = useState(false);
  const [open, toggle] = useState(false);
  const [wide, expand] = useState(false);
  const [prior, resume] = useState(snapshot.last);
  const token = useRef("");
  const pending = useRef(false);
  const draftKey = key + ":draft10:" + week;
  const send = useCallback(
    async (change: LearningChange) => {
      const response = await fetch("/api/design-progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ viewer, lesson: id, preview, change }),
        keepalive: true,
      });
      const data = await response.json();
      if (!response.ok)
        throw Error(data.message || "Could not save. Please try again.");
      return data;
    },
    [viewer, id, preview],
  );
  const save = useCallback(
    async (change: LearningChange) => {
      if (pending.current) return;
      pending.current = true;
      saving(true);
      fail("");
      status(false);
      try {
        const data = await send(change);
        if (change.type === "quiz") {
          feedback(data.feedback);
          set((s) => ({
            ...s,
            submitted: { ...s.submitted, [week]: true },
            answers: { ...s.answers, [week]: change.answers },
            latest: { ...s.latest, [week]: data.score },
            scores: { ...s.scores, [week]: data.best },
            counts: { ...s.counts, [week]: data.count },
          }));
          offer(undefined);
          token.current = "";
          try {
            localStorage.removeItem(draftKey);
          } catch {}
          document.getElementById("wd-title")?.focus();
        } else if (change.type === "task") {
          set((s) => ({
            ...s,
            tasks: { ...s.tasks, [week + "-" + change.index]: change.value },
          }));
        } else if (change.type === "completion") {
          set((s) => ({
            ...s,
            done: Array.from(
              new Set(
                s.done.filter((n) => n !== id).concat(change.value ? [id] : []),
              ),
            ),
          }));
        }
        status(true);
      } catch (e) {
        fail(e instanceof Error ? e.message : "Could not save. Try again.");
      } finally {
        pending.current = false;
        saving(false);
      }
    },
    [send, week, id, draftKey],
  );
  const videoBox = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLElement>(null);
  useEffect(() => {
    const box = rail.current,
      link = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (box && link && box.clientHeight > 0) {
      box.scrollTop +=
        link.getBoundingClientRect().top -
        box.getBoundingClientRect().top -
        box.clientHeight / 3;
    }
  }, [id, open, wide]);
  const quiz = !!questions;
  const target = (n: number, check = false) =>
    "/learn/web-design?lesson=" +
    n +
    (preview ? "&review=1" : "") +
    (check ? "&assessment=1" : "");
  useEffect(() => {
    if (!quiz) return;
    try {
      const old = JSON.parse(localStorage.getItem(key) || "{}");
      const existing = old.answers?.[week];
      const draft = JSON.parse(localStorage.getItem(draftKey) || "null");
      if (
        draft &&
        draft.base === (snapshot.counts[week] || 0) &&
        Array.isArray(draft.answers)
      ) {
        token.current = draft.token || "";
        set((s) => ({
          ...s,
          answers: { ...s.answers, [week]: draft.answers },
          submitted: { ...s.submitted, [week]: false },
        }));
        return;
      }
      if (
        !snapshot.counts[week] &&
        Array.isArray(existing) &&
        existing.length <= questionsPerWeek
      ) {
        if (
          old.quizSize === questionsPerWeek &&
          old.submitted?.[week] &&
          existing.length === questionsPerWeek &&
          existing.every((a) => [0, 1, 2].includes(a))
        )
          offer(existing);
        set((s) => ({ ...s, answers: { ...s.answers, [week]: existing } }));
      }
    } catch {}
  }, [week, key, draftKey, quiz, snapshot]);
  function edit(a: number[]) {
    token.current = "";
    offer(undefined);
    set((s) => ({
      ...s,
      answers: { ...s.answers, [week]: a },
      submitted: { ...s.submitted, [week]: false },
    }));
    try {
      localStorage.setItem(
        draftKey,
        JSON.stringify({ answers: a, base: state.counts[week] || 0 }),
      );
    } catch {}
  }
  function submit(answers: number[], imported = false) {
    token.current ||= crypto.randomUUID();
    try {
      localStorage.setItem(
        draftKey,
        JSON.stringify({
          answers,
          base: state.counts[week] || 0,
          token: token.current,
        }),
      );
    } catch {}
    void save({ type: "quiz", token: token.current, answers, imported });
  }
  useEffect(() => {
    const v = videoBox.current?.querySelector("video");
    if (!v) return;
    const k = key + ":video:" + id;
    const restore = () => {
      let t = snapshot.positions[id];
      if (t === undefined)
        try {
          t = Number(localStorage.getItem(k));
        } catch {}
      if (t > 4 && t < v.duration - 4 && v.currentTime < 1) v.currentTime = t;
    };
    let played = false,
      last = -1,
      at = Date.now();
    const sync = (seconds: number) => {
      if (
        !played ||
        seconds === last ||
        (seconds === 0 && last === -1 && !v.ended)
      )
        return;
      last = seconds;
      at = Date.now();
      void send({ type: "video", seconds }).catch(() => {
        last = -1;
        fail("Video position couldn’t sync. Playback will retry the save.");
      });
    };
    const update = () => {
      if (Date.now() - at > 45000) sync(Math.floor(v.currentTime));
    };
    const pause = () => {
      if (!v.ended && !v.seeking && v.readyState >= 1)
        sync(Math.floor(v.currentTime));
    };
    const play = () => {
      if (!played) at = Date.now();
      played = true;
      resume(id);
    };
    const end = () => {
      sync(0);
      if (preview) void save({ type: "completion", value: true });
    };
    if (v.readyState >= 1) restore();
    v.addEventListener("loadedmetadata", restore);
    v.addEventListener("timeupdate", update);
    v.addEventListener("play", play);
    v.addEventListener("pause", pause);
    v.addEventListener("ended", end);
    window.addEventListener("pagehide", pause);
    return () => {
      pause();
      v.removeEventListener("loadedmetadata", restore);
      v.removeEventListener("timeupdate", update);
      v.removeEventListener("play", play);
      v.removeEventListener("pause", pause);
      v.removeEventListener("ended", end);
      window.removeEventListener("pagehide", pause);
    };
  }, [key, id, preview, snapshot, send, save]);
  const done = new Set(preview ? state.done : completed);
  const count = rows.filter((r) => done.has(r.id)).length;
  const results = state.submitted[week],
    answers = state.answers[week] || [];
  const score = state.latest[week] ?? 0;
  const task = (i: number) => week + "-" + i;
  const next = rows[pos + 1],
    previous = rows[pos - 1];
  const priorRow = rows.find((r) => r.id === prior);
  const percent = Math.round((100 * count) / rows.length);
  const valid = questions?.every((_, i) => Number.isInteger(answers[i]));
  const title = quiz ? "Week " + week + " assessment" : clean(item);
  const focusTop = () => {
    const h = document.getElementById("wd-title");
    h?.focus();
    h?.scrollIntoView({ block: "start" });
  };
  return (
    <div className={"wd room" + (wide ? " focus-room" : "")}>
      <div className="wd-crumb">
        <Link href="/account/courses">My courses</Link>
        <span>/</span>
        <Link href="/store/web-design">Web Design from Scratch</Link>
        {preview && <small>Private preview</small>}
      </div>
      <button
        className="wd-mobile"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        Contents {open ? "−" : "+"}
      </button>
      <div className="wd-grid">
        <article className="wd-main">
          <div className="wd-eyebrow">
            Week {String(week).padStart(2, "0")} <i /> {info.name}
          </div>
          <h1 id="wd-title" tabIndex={-1}>
            {title}
          </h1>
          <div className="wd-meta">
            {quiz
              ? questionsPerWeek + " questions · Project checklist"
              : "Lesson " +
                number(item) +
                " · " +
                (durations[number(item)] || "Video") +
                " · English captions"}

            {!quiz && (
              <button
                className="wd-wide"
                aria-pressed={wide}
                onClick={() => expand(!wide)}
              >
                {wide ? "Show outline" : "Focus mode"}
              </button>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
          {busy && <p role="status">Saving to your account…</p>}
          {synced && !busy && <p role="status">Saved to your account</p>}
          {legacy && quiz && !results && (
            <p>
              A completed quiz was found on this device.{" "}
              <button
                className="wd-outline"
                disabled={busy}
                onClick={() => submit(legacy, true)}
              >
                Import and regrade previous answers
              </button>
            </p>
          )}
          {quiz ? (
            <div className="wd-check">
              <p>{info.goal}</p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (valid && !busy) submit(answers, !!legacy);
                }}
              >
                {results && (
                  <div className="wd-score" role="status">
                    <strong>
                      {score} / {questions.length}
                    </strong>
                    <div>
                      {score === questions.length
                        ? "All answers correct"
                        : "Review your answers"}
                      <small>
                        Best score {state.scores[week]} / {questions.length} ·{" "}
                        {state.counts[week]}{" "}
                        {state.counts[week] === 1 ? "attempt" : "attempts"}{" "}
                        saved
                      </small>
                    </div>
                  </div>
                )}
                {questions.map((q, i) => (
                  <fieldset key={i} disabled={!!results || busy}>
                    <legend>
                      <span>{i + 1}.</span> {q[0]}
                    </legend>
                    {q.slice(1, 4).map((option, j) => (
                      <label
                        key={j}
                        className={
                          results && q[4] === j
                            ? "right"
                            : results && answers[i] === j
                              ? "wrong"
                              : answers[i] === j
                                ? "picked"
                                : ""
                        }
                      >
                        <input
                          type="radio"
                          name={"q" + i}
                          required
                          checked={answers[i] === j}
                          onChange={() => {
                            const a = [...answers];
                            a[i] = j;
                            edit(a);
                          }}
                        />
                        {option}
                        {results && q[4] === j && <b>Correct</b>}
                      </label>
                    ))}
                    {results && (
                      <p>
                        <strong>
                          {q[4] === answers[i]
                            ? "Correct. "
                            : "Check this one. "}
                        </strong>
                        {q[5]}
                      </p>
                    )}
                  </fieldset>
                ))}
                {results ? (
                  <button
                    className="wd-outline"
                    type="button"
                    onClick={() => {
                      edit([]);
                      focusTop();
                    }}
                  >
                    Try again
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="wd-primary"
                    disabled={!valid || busy}
                  >
                    Check answers ·{" "}
                    {answers.filter((a) => Number.isInteger(a)).length} /{" "}
                    {questions.length}
                  </button>
                )}
              </form>
              <div className="wd-practical">
                <div className="wd-eyebrow">Project work</div>
                <h2>{info.task}</h2>
                {info.steps.map((step, i) => (
                  <label key={i}>
                    <input
                      type="checkbox"
                      checked={!!state.tasks[task(i)]}
                      disabled={busy}
                      onChange={(e) =>
                        void save({
                          type: "task",
                          index: i,
                          value: e.target.checked,
                        })
                      }
                    />
                    {step}
                  </label>
                ))}
                <small>
                  Submitted quizzes and checklist items are saved to your
                  account. Use your instructor’s submission channel for project
                  files.
                </small>
              </div>
              {downloads}
              {body}
            </div>
          ) : (
            <>
              <div className="wd-video" ref={videoBox}>
                {video}
              </div>
            </>
          )}
          <div className="wd-controls">
            {quiz ? (
              <Link className="wd-outline" href={target(id)}>
                ← Back to lesson
              </Link>
            ) : previous ? (
              <Link className="wd-outline" href={target(previous.id)}>
                ← Previous
              </Link>
            ) : null}
            {!quiz &&
              (preview ? (
                <button
                  className="wd-mark"
                  aria-pressed={done.has(id)}
                  disabled={busy}
                  onClick={() =>
                    void save({ type: "completion", value: !done.has(id) })
                  }
                >
                  {done.has(id) ? "✓ Completed" : "Mark complete"}
                </button>
              ) : (
                complete
              ))}
            {last && !quiz ? (
              <Link className="wd-primary" href={target(id, true)}>
                Take assessment →<LessonPending />
              </Link>
            ) : next ? (
              <Link className="wd-primary" href={target(next.id)}>
                {quiz ? "Next week" : "Next lesson"} →<LessonPending />
              </Link>
            ) : (
              <Link className="wd-primary" href="/account/courses">
                My courses →
              </Link>
            )}
          </div>
          {!quiz && (
            <>
              {downloads}
              <section className="wd-overview">
                <div className="wd-eyebrow">This week</div>
                <h2>{info.task}</h2>
                <p>{info.goal}</p>
                {body}
              </section>
            </>
          )}
        </article>
        <aside
          className={"wd-rail" + (open ? " visible" : "")}
          aria-label="Course contents"
        >
          <div className="wd-head">
            <h2>Course content</h2>
            <div>
              <span>
                {count} of {rows.length} lessons
              </span>
              <b>{percent}%</b>
            </div>
            <progress value={count} max={rows.length} />
            <small>
              {Object.keys(state.scores).length} of{" "}
              {new Set(rows.map(weekOf)).size} assessments attempted
              {preview ? " · Private preview activity" : ""}
            </small>
            {priorRow && priorRow.id !== id && (
              <Link className="wd-resume" href={target(priorRow.id)}>
                Resume {number(priorRow)} · {clean(priorRow)} →
              </Link>
            )}
          </div>
          <nav ref={rail} aria-label="Weekly lessons">
            {weeks.map((w, i) => {
              const list = rows.filter((r) => weekOf(r) === i + 1);
              if (!list.length) return null;
              const best = state.scores[i + 1];
              return (
                <details key={i} open={week === i + 1}>
                  <summary>
                    <span>
                      Week {i + 1}{" "}
                      <em>
                        {list.filter((r) => done.has(r.id)).length}/
                        {list.length}
                      </em>
                    </span>
                    {w.name}
                  </summary>
                  {list.map((r) => (
                    <Link
                      key={r.id}
                      prefetch={false}
                      href={target(r.id)}
                      aria-current={!quiz && r.id === id ? "page" : undefined}
                    >
                      <span
                        className={
                          "wd-symbol" + (done.has(r.id) ? " is-done" : "")
                        }
                      >
                        {done.has(r.id) ? "✓" : "▶"}
                      </span>
                      <span>
                        {number(r)} · {clean(r)}
                        <LessonPending />
                      </span>
                      <time>{durations[number(r)]}</time>
                    </Link>
                  ))}
                  {list.length === w.count && (
                    <Link
                      prefetch={false}
                      className="wd-exam"
                      href={target(list.at(-1)!.id, true)}
                      aria-current={quiz && week === i + 1 ? "page" : undefined}
                    >
                      <span className="wd-symbol">✎</span>
                      <span>
                        Week {i + 1} assessment
                        <LessonPending />
                      </span>
                      <time>
                        {best == null
                          ? questionsPerWeek + " Q"
                          : best + "/" + questionsPerWeek}
                      </time>
                    </Link>
                  )}
                </details>
              );
            })}
          </nav>
        </aside>
      </div>
    </div>
  );
}
