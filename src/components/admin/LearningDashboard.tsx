"use client";
import { useEffect, useState } from "react";
import type { StudentRow } from "@/services/learning-report";
import { weeks, questionsPerWeek } from "@/lib/web-design";
const total = weeks.reduce((n, w) => n + w.count, 0),
  tasks = weeks.reduce((n, w) => n + w.steps.length, 0);
function date(d: string) {
  return d
    ? new Date(d).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "Not started";
}
function mean(values: number[]) {
  return values.length
    ? Math.round(
        (values.reduce((a, b) => a + b, 0) / values.length / questionsPerWeek) *
          100,
      ) + "%"
    : "—";
}
type Attempts = {
  docs: {
    id: number;
    score: number;
    total: number;
    week: number;
    createdAt: string;
    imported: boolean;
  }[];
  more: boolean;
};
export function LearningDashboard() {
  const [preview, mode] = useState(false),
    [rows, show] = useState<StudentRow[]>([]),
    [loading, wait] = useState(true),
    [error, fail] = useState(false),
    [rev, reload] = useState(0),
    [search, filter] = useState(""),
    [student, select] = useState(0),
    [attempts, results] = useState<Attempts>(),
    [page, go] = useState(1),
    [offset, move] = useState(0),
    [historyError, historyFailed] = useState(false);
  const url = "/api/design-report?preview=" + Number(preview);
  useEffect(() => {
    const c = new AbortController();
    wait(true);
    fail(false);
    show([]);
    select(0);
    move(0);
    fetch(url, { signal: c.signal, cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((data) => {
        if (!c.signal.aborted) show(data);
      })
      .catch(() => {
        if (!c.signal.aborted) fail(true);
      })
      .finally(() => {
        if (!c.signal.aborted) wait(false);
      });
    return () => c.abort();
  }, [url, rev]);
  useEffect(() => {
    results(undefined);
    historyFailed(false);
    if (!student) return;
    const c = new AbortController();
    fetch(url + "&student=" + student + "&page=" + page, {
      signal: c.signal,
      cache: "no-store",
    })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((data) => {
        if (!c.signal.aborted) results(data);
      })
      .catch(() => {
        if (!c.signal.aborted) historyFailed(true);
      });
    return () => c.abort();
  }, [student, page, url]);
  const list = rows.filter((x) =>
    (x.name + " " + x.email)
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const active = rows.find((x) => x.id === student);
  return (
    <section className="pans-learning">
      <div className="pl-header">
        <h2>Web Design from Scratch</h2>
        <button type="button" onClick={() => reload(rev + 1)}>
          Refresh
        </button>
      </div>
      <div className="pl-tools">
        <button aria-pressed={!preview} onClick={() => mode(false)}>
          Students
        </button>
        <button aria-pressed={preview} onClick={() => mode(true)}>
          Private previews
        </button>
        <input
          aria-label="Find a learner"
          value={search}
          placeholder="Search name or email"
          onChange={(e) => {
            filter(e.target.value);
            move(0);
            select(0);
          }}
        />
      </div>
      {loading ? (
        <p role="status">Loading course progress…</p>
      ) : error ? (
        <p role="alert">Couldn’t load progress. Please refresh.</p>
      ) : (
        <>
          <div className="pl-stats">
            {[
              [preview ? "Reviewers" : "Students", rows.length],
              [
                "Lessons complete",
                rows.filter((r) => r.completed === total).length,
              ],
              [
                "All quizzes attempted",
                rows.filter((r) => Object.keys(r.best).length === weeks.length)
                  .length,
              ],
              [
                "Mean best score",
                mean(rows.flatMap((r) => Object.values(r.best))),
              ],
            ].map(([label, n]) => (
              <div key={label}>
                <b>{n}</b>
                {label}
              </div>
            ))}
          </div>
          <p>
            Each week shows the best score out of 10. A dash means no submission
            and is excluded from the average. Select a name for retakes and
            dates.
          </p>
          {list.length ? (
            <div className="pl-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Learner</th>
                    <th>Lessons</th>
                    <th>Quizzes</th>
                    {weeks.map((w, i) => (
                      <th key={i} title={w.name}>
                        W{i + 1}
                      </th>
                    ))}
                    <th>Average</th>
                    <th>Last activity</th>
                  </tr>
                </thead>
                <tbody>
                  {list.slice(offset, offset + 20).map((r) => (
                    <tr key={r.id}>
                      <td>
                        <button
                          onClick={() => {
                            select(student === r.id ? 0 : r.id);
                            go(1);
                          }}
                          aria-expanded={student === r.id}
                        >
                          {r.name}
                        </button>
                        <small>{r.email}</small>
                      </td>
                      <td>
                        {r.completed}/{total}
                        <progress max={total} value={r.completed} />
                      </td>
                      <td>
                        {Object.keys(r.best).length}/{weeks.length}
                      </td>
                      {weeks.map((w, i) => (
                        <td key={i}>{r.best[i + 1] ?? "—"}</td>
                      ))}
                      <td>{mean(Object.values(r.best))}</td>
                      <td>{date(r.updated)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>
              {search
                ? "No matching learners."
                : preview
                  ? "No preview activity yet."
                  : "No student enrolments yet. Reviewer activity is under Private previews."}
            </p>
          )}
          {list.length > 20 && (
            <div className="pl-tools">
              <button
                disabled={!offset}
                onClick={() => {
                  move(offset - 20);
                  select(0);
                }}
              >
                Previous
              </button>
              {offset + 1}–{Math.min(offset + 20, list.length)} of {list.length}
              <button
                disabled={offset + 20 >= list.length}
                onClick={() => {
                  move(offset + 20);
                  select(0);
                }}
              >
                Next
              </button>
            </div>
          )}
          {active && (
            <div className="pl-detail">
              <h3>{active.name} · Attempt history</h3>
              <p>
                {active.last ? "Last video · " + active.last + " · " : ""}
                {active.tasks}/{tasks} project checks completed
              </p>
              {historyError ? (
                <p role="alert">History unavailable. Please refresh.</p>
              ) : !attempts ? (
                <p>Loading attempts…</p>
              ) : attempts.docs.length ? (
                <>
                  <div className="pl-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Assessment</th>
                          <th>Score</th>
                          <th>Best</th>
                          <th>Attempts</th>
                          <th>Saved</th>
                        </tr>
                      </thead>
                      <tbody>
                        {attempts.docs.map((a) => (
                          <tr key={a.id}>
                            <td>
                              Week {a.week} · {weeks[a.week - 1]?.name}
                            </td>
                            <td>
                              {a.score}/{a.total}
                            </td>
                            <td>
                              {active.best[a.week]}/{a.total}
                            </td>
                            <td>{active.attempts[a.week]}</td>
                            <td>
                              {new Date(a.createdAt).toLocaleString("en-GB")}
                              {a.imported ? " · Imported" : ""}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {(attempts.more || page > 1) && (
                    <div className="pl-tools">
                      <button
                        disabled={page === 1}
                        onClick={() => go(page - 1)}
                      >
                        Newer
                      </button>
                      <button
                        disabled={!attempts.more}
                        onClick={() => go(page + 1)}
                      >
                        Older
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <p>No quiz submissions yet.</p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
