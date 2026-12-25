import { coursePlaybackAccess } from "@/lib/access";
import { readState } from "@/services/learning";
import { CourseRoom } from "@/components/CourseRoom";
import { checks } from "@/lib/web-design-checks";
import { weeks } from "@/lib/web-design";
import { LessonPending } from "@/components/LessonPending";
import { courseSources } from "@/lib/video-uploads";
import { createLocalReq } from "payload";
import { activeGrants } from "@/lib/access";
import { isStaff, relationID } from "@/lib/domain";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCMS, getSession, mediaURL } from "@/lib/payload";
import { Body, PageIntro } from "@/components/Content";
import { ActionButton } from "@/components/ActionForm";
import { externalURL } from "@/lib/security";
import { CourseVideo } from "@/components/CourseVideo";
export const metadata = {
  title: "Your learning",
  robots: { index: false, follow: false },
};
export default async function Learn({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    lesson?: string;
    assessment?: string;
    review?: string;
  }>;
}) {
  const [{ slug }, query, payload] = await Promise.all([
    params,
    searchParams,
    getCMS(),
  ]);
  const [courses, { user, req, access }] = await Promise.all([
    payload.find({
      collection: "courses",
      where: { slug: { equals: slug } },
      limit: 1,
      pagination: false,
      depth: 0,
      overrideAccess: false,
      select: { title: true, isFree: true },
    }),
    getSession().then(async (user) => {
      const req = await createLocalReq(
        { user: user || undefined, context: { learningGrantScope: {} } },
        payload,
      );
      return { user, req, access: user ? (await activeGrants(req)).docs : [] };
    }),
  ]);
  const course = courses.docs[0];
  if (!course) notFound();
  const reviewRequested = slug === "web-design" && query.review === "1";
  const grants = access.filter((g) => relationID(g.course) === course.id);
  const invited =
    user &&
    slug === "web-design" &&
    grants.some((g) => g.key === "course-preview:" + course.id + ":" + user.id);
  const reviewing = Boolean(invited || (isStaff(user) && reviewRequested));
  const suffix = reviewing ? "&review=1" : "";
  const outlinePromise = payload.find({
    req,
    pagination: false,
    draft: reviewing,
    collection: "lessons",
    where: reviewing
      ? { course: { equals: course.id } }
      : {
          and: [
            { course: { equals: course.id } },
            { _status: { equals: "published" } },
            { reviewStatus: { equals: "approved" } },
          ],
        },
    sort: "position",
    limit: 300,
    depth: 0,
    overrideAccess: !reviewing,
    user: user || undefined,
    select: {
      id: true,
      title: true,
      module: true,
      preview: true,
      position: true,
    },
  });
  const progressPromise =
    user && !reviewing
      ? payload.find({
          collection: "progress",
          where: {
            and: [
              { owner: { equals: user.id } },
              { course: { equals: course.id } },
            ],
          },
          limit: 500,
          pagination: false,
          select: { lesson: true },
          depth: 0,
          overrideAccess: false,
          user,
        })
      : { docs: [] };
  // A direct lesson link can load alongside the outline. Keep both the
  // access policy and course filter, and use only a matching outline row.
  const requested = relationID(query.lesson);
  const loadLesson = async (id?: number) =>
    (
      await payload.find({
        collection: "lessons",
        req,
        where: {
          and: [
            { course: { equals: course.id } },
            ...(id ? [{ id: { equals: id } }] : []),
            ...(reviewing
              ? []
              : [
                  { _status: { equals: "published" } },
                  { reviewStatus: { equals: "approved" } },
                ]),
          ],
        },
        sort: "position",
        pagination: false,
        limit: 1,
        select: {
          title: true,
          module: true,
          content: true,
          videoFile: true,
          attachments: true,
          videoURL: true,
          _status: true,
        },
        draft: reviewing,
        overrideAccess: false,
        user: user || undefined,
        depth: 0,
      })
    ).docs[0];
  const early =
    requested && requested <= 2147483647 && (reviewing || grants.length)
      ? requested
      : undefined;
  const [snapshot, outline, progress, loaded] = await Promise.all([
    user && slug === "web-design" && (reviewing || grants.length)
      ? readState(payload, course.id, user.id, reviewing)
      : null,
    outlinePromise,
    progressPromise,
    early || (!query.lesson && (reviewing || grants.length))
      ? loadLesson(early)
      : null,
  ]);
  const selected =
    outline.docs.find((x) => String(x.id) === query.lesson) || outline.docs[0];
  let lesson: any = null;
  if (selected && (reviewing || selected.preview || grants.length))
    lesson =
      loaded?.id === selected.id ? loaded : await loadLesson(selected.id);
  // Resolve only this lesson's files in one policy-checked request. The
  // server never signs a raw relationship ID or a missing file.
  if (lesson) {
    const fileIDs = Array.from(
      new Set(
        [
          lesson.videoFile,
          ...(lesson.attachments ?? []).map((a: any) => a.file),
        ]
          .map(relationID)
          .filter((n): n is number => !!n),
      ),
    );
    if (fileIDs.length) {
      const included = await payload.find({
        collection: "files",
        req,
        context: { coursePlaybackAccess, requestedCourseFiles: fileIDs },
        user: user || undefined,
        overrideAccess: false,
        where: { id: { in: fileIDs } },
        pagination: false,
        depth: 0,
        limit: fileIDs.length,
      });
      const byID = new Map(included.docs.map((item) => [item.id, item]));
      lesson = {
        ...lesson,
        videoFile: byID.get(relationID(lesson.videoFile)!),
        attachments: (lesson.attachments ?? []).map((a: any) => ({
          ...a,
          file: byID.get(relationID(a.file)!),
        })),
      };
    }
  }
  const completed = new Set(
    progress.docs.map((x: any) =>
      String(typeof x.lesson === "object" ? x.lesson.id : x.lesson),
    ),
  );
  const grouped =
    slug === "web-design" &&
    outline.docs.length > 0 &&
    outline.docs.every((item) => item.module?.startsWith("Week "));
  const groups: Record<string, typeof outline.docs> = Object.create(null);
  for (const item of outline.docs)
    (groups[grouped ? item.module! : "all"] ??= []).push(item);
  const currentIndex = outline.docs.findIndex((x) => x.id === selected?.id);
  const next = outline.docs[currentIndex + 1];
  const resources = (lesson?.attachments || []).filter((item: any) =>
    mediaURL(item.file),
  );

  const video =
    lesson && (lesson.videoFile || externalURL(lesson.videoURL)) ? (
      <>
        {lesson.videoFile && (
          <CourseVideo
            key={lesson.id}
            source={mediaURL(lesson.videoFile)}
            {...(user ? await courseSources(lesson.videoFile) : {})}
            captions={
              lesson.videoFile.filename?.startsWith("web-design-")
                ? "/api/course-captions?id=" + lesson.videoFile.id
                : undefined
            }
            refreshable
          />
        )}
        {!lesson.videoFile && externalURL(lesson.videoURL) && (
          <CourseVideo
            source={externalURL(lesson.videoURL)!}
            refreshable={false}
          />
        )}
      </>
    ) : null;
  const downloads = resources.length ? (
    <>
      {" "}
      {resources.length > 0 && (
        <section
          className="lesson-downloads"
          aria-labelledby="resources-heading"
        >
          <h2 id="resources-heading">Lesson resources</h2>
          {resources.map(({ id, file }: any) => {
            const type =
              file.filename?.split(".").pop()?.toUpperCase() || "FILE";
            const bytes = file.filesize;
            const size =
              bytes > 0
                ? bytes >= 1048576
                  ? (bytes / 1048576).toFixed(1) + " MB"
                  : Math.ceil(bytes / 1024) + " KB"
                : "";
            return (
              <a
                className="lesson-download"
                key={id || file.id}
                href={mediaURL(file)}
                download
              >
                <span className="lesson-file-type" data-type={type}>
                  {type}
                </span>
                <span className="lesson-file-name">
                  {file.label || file.filename}
                  {size && <small>{size}</small>}
                </span>
                <span className="lesson-download-action">
                  <svg
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
                  </svg>
                  Download
                </span>
              </a>
            );
          })}
        </section>
      )}{" "}
    </>
  ) : null;
  if (snapshot && user && lesson && grouped && (reviewing || grants.length)) {
    const week = Number(selected.module?.match(/Week (\d+)/)?.[1]);
    const assessment =
      query.assessment === "1" &&
      next?.module !== selected.module &&
      groups[selected.module!].length === weeks[week - 1]?.count;
    if (weeks[week - 1])
      return (
        <CourseRoom
          key={[user.id, lesson.id, assessment, reviewing].join("-")}
          id={selected.id}
          viewer={user.id}
          preview={reviewing}
          rows={outline.docs.map((r) => ({
            id: r.id,
            title: r.title,
            module: r.module,
          }))}
          completed={Array.from(completed, Number)}
          video={assessment ? null : video}
          downloads={downloads}
          body={<Body data={lesson.content} />}
          snapshot={snapshot}
          questions={
            assessment
              ? checks[week - 1].map((q) =>
                  snapshot.submitted[week]
                    ? q
                    : [q[0], q[1], q[2], q[3], -1, ""],
                )
              : undefined
          }
          complete={
            completed.has(String(lesson.id)) ? (
              <span>✓ Completed</span>
            ) : (
              <ActionButton
                action="complete-lesson"
                data={{ lesson: lesson.id }}
                className="wd-mark"
              >
                Mark complete
              </ActionButton>
            )
          }
        />
      );
  }
  const products =
    !lesson && user && !course.isFree
      ? await payload.find({
          depth: 0,
          pagination: false,
          select: { slug: true },
          collection: "products",
          where: { course: { equals: course.id } },
          limit: 1,
          overrideAccess: false,
        })
      : { docs: [] };
  return (
    <div className="wrap page-shell" style={{ minHeight: "90svh" }}>
      <Link className="back-link" href="/account/courses">
        Your courses
      </Link>
      <div
        className={
          grouped ? "learning-layout weekly-course" : "learning-layout"
        }
      >
        <aside>
          <p className="section-tag">
            {reviewing ? "Web Design from Scratch" : course.title}
          </p>
          {!reviewing && grants.length > 0 && (
            <p className="form-note">
              {completed.size} of {outline.totalDocs} lessons complete
            </p>
          )}
          <nav className="lesson-nav" aria-label="Course lessons">
            {Object.entries(groups).map(([week, items]) => {
              const links = items.map((item) => {
                const status = completed.has(String(item.id))
                  ? "Completed"
                  : item.preview
                    ? "Preview"
                    : grouped
                      ? null
                      : item.module || "Lesson";
                return (
                  <Link
                    key={item.id}
                    prefetch={false}
                    href={"/learn/" + slug + "?lesson=" + item.id + suffix}
                    aria-current={item.id === selected?.id ? "page" : undefined}
                  >
                    {item.title}
                    <LessonPending />
                    {status && <small>{status}</small>}
                  </Link>
                );
              });
              return grouped ? (
                <details
                  key={week + "-" + selected?.id}
                  open={week === selected?.module}
                >
                  <summary>{week}</summary>
                  {links}
                </details>
              ) : (
                links
              );
            })}
          </nav>
        </aside>
        <article className="lesson-content">
          {lesson ? (
            <>
              <span className="section-tag">
                {lesson.module || course.title}
              </span>
              <h1>{lesson.title}</h1>
              {reviewing && (
                <p className="form-note">
                  Private course preview · Lesson {currentIndex + 1} of{" "}
                  {outline.totalDocs} · {lesson._status}
                </p>
              )}
              {video}
              {downloads}
              <Body data={lesson.content} />
              <div className="lesson-actions">
                {reviewing ? (
                  <span className="form-note">
                    Preview · Progress is not recorded
                  </span>
                ) : grants.length > 0 ? (
                  completed.has(String(lesson.id)) ? (
                    <span className="inline-status">Lesson complete</span>
                  ) : (
                    <ActionButton
                      action="complete-lesson"
                      data={{ lesson: lesson.id }}
                      className="btn-primary"
                    >
                      Mark as complete
                    </ActionButton>
                  )
                ) : (
                  <span className="form-note">
                    Enrol to save your progress.
                  </span>
                )}
                {next && (
                  <Link
                    className="quiet-link"
                    prefetch={false}
                    href={"/learn/" + slug + "?lesson=" + next.id + suffix}
                  >
                    Next lesson <LessonPending />
                  </Link>
                )}
              </div>
            </>
          ) : (
            <>
              <PageIntro
                title={selected?.title || course.title}
                description={
                  outline.docs.length
                    ? "Enrol in this course to access the lessons and save your progress."
                    : "The course content is being prepared."
                }
              />
              {!user ? (
                <Link
                  className="btn-primary"
                  href={
                    "/sign-in?next=" +
                    encodeURIComponent(
                      "/learn/" + slug + (reviewRequested ? "?review=1" : ""),
                    )
                  }
                >
                  Sign in to continue
                </Link>
              ) : course.isFree ? (
                <ActionButton
                  action="enroll"
                  data={{ course: course.id }}
                  className="btn-primary"
                >
                  Enrol for free
                </ActionButton>
              ) : products.docs[0] ? (
                <Link
                  className="btn-primary"
                  href={"/store/" + products.docs[0].slug}
                >
                  View course and enrol
                </Link>
              ) : null}
            </>
          )}
        </article>
      </div>
    </div>
  );
}
