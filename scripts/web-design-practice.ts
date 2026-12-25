import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shutdown } from "./shutdown";
process.loadEnvFile(".env.local");
const html = readFileSync(join(process.argv[2], "Start here.html"), "utf8");
const weeks = [...html.matchAll(/<h3>Practice<\/h3><p>(.*?)<\/p>/gs)].map(
  (m) => m[1],
);
const final = html.split("FINAL SUBMISSION</small>")[1].split("</aside>")[0];
const submission = [...final.matchAll(/<(?:h3|p)>(.*?)<\/(?:h3|p)>/gs)].map(
  (m) => m[1],
);
if (weeks.length !== 8 || submission.length !== 4) throw Error("Check guide");
const notes: Record<string, string[]> = {};
["1.3", "2.5b", "3.p", "4.5", "5.3", "6.4", "7.5", "8.6"].forEach((key, i) => {
  notes[key] = ["Week " + (i + 1) + " practice", weeks[i]];
});
notes["8.6"].push(...submission);
notes["1.1"] = [
  "Your course project",
  "Allow 5–7 hours each week including practice. Set up a project folder for your brief, design files, screenshots and tests. The demonstrations use Figma and Figma Make. Check your available credits before generating. A public subdomain is fine. Buying a domain is optional.",
  "Extract the student toolkit and open Start here.html to use the worksheets and calculator. Use the video player’s captions menu to turn on English subtitles.",
];
notes["6.2"] = [
  "Search visibility",
  "In this demonstration the site is excluded from search results. Review this setting before a public launch. A shared link can still work when a site is excluded from search.",
];
notes["6.4"].push(
  "Check whether you selected Cloudflare Pages or Workers. Match your project settings to that choice. Never paste sensitive client information into an AI tool.",
);
function content(lines: string[]) {
  return {
    root: {
      type: "root",
      direction: "ltr" as const,
      format: "" as const,
      indent: 0,
      version: 1,
      children: lines.map((text, i) => ({
        type: "paragraph",
        version: 1,
        direction: "ltr",
        format: "",
        indent: 0,
        textFormat: 0,
        textStyle: "",
        children: [
          {
            type: "text",
            version: 1,
            text,
            detail: 0,
            format: i === 0 || text === submission[0] ? 1 : 0,
            mode: "normal",
            style: "",
          },
        ],
      })),
    },
  };
}
const { getPayload } = await import("payload");
const db = await getPayload({
  config: (await import("../src/payload.config")).default,
});
try {
  const course = await db.findByID({ collection: "courses", id: 1, depth: 0 });
  const sale = await db.find({
    collection: "products",
    where: { course: { equals: 1 } },
    depth: 0,
  });
  if (
    course.slug !== "web-design" ||
    sale.docs.length !== 1 ||
    sale.docs[0].salesOpen !== false
  )
    throw Error("Check course");
  const lessons = await db.find({
    collection: "lessons",
    where: { course: { equals: 1 } },
    limit: 50,
    depth: 0,
    draft: true,
  });
  let count = 0;
  for (const [k, lines] of Object.entries(notes)) {
    if (lines.some((line) => /[<>]/.test(line))) throw Error("Check text " + k);
    const l = lessons.docs.find(
      (item) => item.slug === "web-design-" + k.replace(".", "-"),
    );
    if (!l) continue;
    if (
      l._status !== "draft" ||
      l.preview ||
      l.reviewStatus !== "draft" ||
      !l.videoFile
    )
      throw Error("Check draft " + k);
    if (!l.content) {
      await db.update({
        collection: "lessons",
        id: l.id,
        draft: true,
        context: { system: true },
        data: { content: content(lines), _status: "draft" },
      });
      console.log("Practice added", k);
    }
    const saved = await db.findByID({
      collection: "lessons",
      id: l.id,
      draft: true,
      depth: 0,
    });
    if (
      saved.videoFile !== l.videoFile ||
      saved.attachments?.length !== l.attachments?.length ||
      !lines.every((line) =>
        JSON.stringify(saved.content).includes(JSON.stringify(line)),
      )
    )
      throw Error("Review lesson " + k);
    count++;
  }
  console.log("Verified notes", count);
} finally {
  await shutdown(db);
}
