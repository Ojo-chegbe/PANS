import type { TypedUser } from "payload";
import { getCMS } from "@/lib/payload";
import { readState } from "@/services/learning";
import { weeks } from "@/lib/web-design";
export async function DesignSummary({
  user,
  course,
  preview,
}: {
  user: TypedUser;
  course: number;
  preview: boolean;
}) {
  const db = await getCMS();
  const [data, progress] = await Promise.all([
    readState(db, course, user.id, preview),
    preview
      ? null
      : db.count({
          collection: "progress",
          user,
          overrideAccess: false,
          where: {
            and: [
              { owner: { equals: user.id } },
              { course: { equals: course } },
            ],
          },
        }),
  ]);
  const done = preview ? data.done.length : progress?.totalDocs || 0;
  const total = weeks.reduce((n, w) => n + w.count, 0);
  return (
    <div className="wd-summary">
      <b>
        {done} of {total} lessons complete · {Object.keys(data.scores).length}{" "}
        of {weeks.length} assessments submitted
      </b>
      <progress aria-label="Lesson completion" value={done} max={total} />
      {Object.keys(data.scores).length > 0 && (
        <details>
          <summary>My assessment results</summary>
          <div>
            <table>
              <thead>
                <tr>
                  <th>Week</th>
                  <th>Latest</th>
                  <th>Best</th>
                  <th>Attempts</th>
                </tr>
              </thead>
              <tbody>
                {weeks.map((w, i) => {
                  const n = i + 1;
                  return (
                    <tr key={w.name}>
                      <td>
                        {n} · {w.name}
                      </td>
                      <td>
                        {data.latest[n] === undefined
                          ? "—"
                          : data.latest[n] + "/10"}
                      </td>
                      <td>
                        {data.scores[n] === undefined
                          ? "—"
                          : data.scores[n] + "/10"}
                      </td>
                      <td>{data.counts[n] || 0}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
