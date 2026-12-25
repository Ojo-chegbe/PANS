import Link from "next/link";
import { weeks, questionsPerWeek } from "@/lib/web-design";
export function DesignLanding({
  action,
  price,
}: {
  action: React.ReactNode;
  price: string;
}) {
  return (
    <div className="wd wd-store">
      <div className="wd-crumb">
        <Link href="/store">← Digital Hub</Link>
        <span>/</span>Courses
      </div>
      <section className="wd-hero">
        <div>
          <div className="wd-eyebrow">
            Beginner course <i /> Self-paced
          </div>
          <h1>Web Design from Scratch</h1>
          <p>
            Plan, design and publish a website with AI. Follow Gather Catering
            from its first wireframe to a working site, then build a project of
            your own.
          </p>
          <div className="wd-entry">
            {price && <b>{price}</b>}
            {action}
          </div>
        </div>
      </section>
      <div className="wd-stats">
        {[
          ["8 weeks", "5–7 hours per week"],
          ["40 lessons", "4 h 19 min of video"],
          [
            "8 assessments",
            weeks.length * questionsPerWeek + " practice questions",
          ],
          ["15 downloads", "Templates and guides"],
        ].map(([v, l]) => (
          <div key={v}>
            <b>{v}</b>
            <span>{l}</span>
          </div>
        ))}
      </div>
      <div className="wd-grid">
        <section>
          <h2>Course outline</h2>
          {weeks.map((w, i) => (
            <details className="wd-syllabus" key={i} open={i === 0}>
              <summary>
                <span>{String(i + 1).padStart(2, "0")}</span>
                <b>{w.name}</b>
                <small>
                  {w.count} lessons · {w.minutes} min
                </small>
              </summary>
              <p>{w.goal}</p>
              <p>
                <b>Project</b> · {w.task}
              </p>
              <p>
                <b>Assessment</b> · {questionsPerWeek} questions and a project
                checklist
              </p>
            </details>
          ))}
        </section>
        <aside>
          <div className="wd-outcome">
            <h2>Your final project</h2>
            <p>
              A live website with a homepage, at least three additional pages
              and a case study you can share with clients.
            </p>
            <h3>What you’ll need</h3>
            <p>
              A computer, a browser, internet access and accounts for Figma and
              Figma Make. AI credits and optional custom domains may cost extra.
            </p>
            <h3>Course materials</h3>
            <p>
              English captions, editable planning worksheets, testing
              checklists, a pricing calculator and a client handover template.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
