import { readFileSync, existsSync } from "node:fs";
import { shutdown } from "./shutdown";
process.loadEnvFile(".env.local");
const { getPayload } = await import("payload");
const config = (await import("../src/payload.config")).default;
const db = await getPayload({ config });
const modules = [
  "Understand websites",
  "Plan your website",
  "Design the interface",
  "Build with Figma Make",
  "Connect and test",
  "Publish your website",
  "Domains and handover",
  "Portfolio and final project",
];
const kits: Record<string, string> = {
  "01": "Website planning workbook",
  "02": "Client discovery questionnaire",
  "03": "Website content template",
  "04": "Design and inspiration checklist",
  "05": "AI prompting guide and prompt library",
  "06": "Website testing checklist",
  "07": "Website launch checklist",
  "08": "Client handover template",
  "09": "Website pricing calculator",
  "10": "Client proposal and quotation",
  "11": "Final project submission template",
  curriculum: "Course curriculum",
  toolkit: "Complete student toolkit",
  "test-log": "Website test log",
  deployment: "Adapted Cloudflare deployment prompt",
};
const refs: Record<string, string[]> = {
  "1.1": ["curriculum", "toolkit"],
  "2.1": ["01", "02"],
  "2.2": ["02"],
  "2.3": ["01"],
  "2.4": ["03"],
  "3.1": ["04"],
  "3.P": ["04"],
  "4.1": ["05"],
  "4.3": ["05"],
  "4.5": ["06", "test-log"],
  "5.3": ["06", "test-log"],
  "6.1": ["07"],
  "6.3": ["07"],
  "6.4": ["deployment", "07"],
  "7.5": ["08"],
  "8.4": ["02", "10"],
  "8.5": ["09", "10"],
  "8.6": ["11", "toolkit"],
};
const context = { system: true };
try {
  const course = (
    await db.find({
      collection: "courses",
      where: { slug: { equals: "web-design" } },
      depth: 0,
    })
  ).docs[0];
  if (!course || course.id !== 1) throw Error("Unexpected course");
  const product = (
    await db.find({
      collection: "products",
      where: { course: { equals: course.id } },
      depth: 0,
    })
  ).docs[0];
  if (!product || product.salesOpen !== false)
    throw Error("Sales must stay closed");
  const ids: Record<string, number> = {};
  async function file(
    filename: string,
    label: string,
    meta?: { size: number; id: string },
  ) {
    const prev = (
      await db.find({
        collection: "files",
        where: { filename: { equals: filename } },
        depth: 0,
        limit: 1,
      })
    ).docs[0];
    if (prev) {
      if (
        prev.visibility !== "private" ||
        (meta && (prev.filesize !== meta.size || prev._objectKey !== meta.id))
      )
        throw Error("File conflict");
      return prev.id;
    }
    const doc = await db.create({
      collection: "files",
      overrideAccess: true,
      context: { system: true, verifiedVideoUpload: !!meta },
      data: {
        label,
        visibility: "private",
        ...(meta
          ? {
              filename,
              filesize: meta.size,
              mimeType: "video/mp4",
              prefix: "files",
              _objectKey: meta.id,
            }
          : {}),
      },
      ...(!meta ? { filePath: ".data/web-design-kit/" + filename } : {}),
    });
    return doc.id;
  }
  const ready = new Set<number>();
  for (
    let pass = 0;
    pass < (process.argv.includes("--wait") ? 600 : 1);
    pass++
  ) {
    for (let n = 1; n <= 40; n++) {
      const path = ".data/web-design-" + n + ".json";
      if (ready.has(n) || !existsSync(path)) continue;
      const m = JSON.parse(readFileSync(path, "utf8"));
      if (
        m.position !== n ||
        !/^[a-f0-9]{32}$/.test(m.id) ||
        m.filename !==
          "web-design-" +
            m.k.replace(".", "-").toLowerCase() +
            "-" +
            m.id.slice(0, 8) +
            ".mp4" ||
        !/^web-design-[1-8]-[a-z0-9]+-[a-f0-9]{8}\.mp4$/.test(m.filename)
      )
        throw Error("Check staging metadata");
      const slug = "web-design-" + m.k.replace(".", "-").toLowerCase();
      const prev = (
        await db.find({
          collection: "lessons",
          where: { slug: { equals: slug } },
          depth: 0,
          draft: true,
          limit: 1,
        })
      ).docs[0];
      if (prev) {
        if (
          prev.course !== course.id ||
          prev.preview ||
          prev._status !== "draft" ||
          prev.position !== n ||
          !prev.videoFile ||
          (
            await db.findByID({
              collection: "files",
              id:
                typeof prev.videoFile === "object"
                  ? prev.videoFile.id
                  : prev.videoFile,
              depth: 0,
            })
          ).filename !== m.filename
        )
          throw Error("Lesson conflict " + slug);
        ready.add(n);
        continue;
      }
      const attachments = [];
      for (const key of refs[m.k] || []) {
        const ext = ["deployment", "toolkit", "test-log"].includes(key)
          ? "zip"
          : "pdf";
        ids[key] ??= await file("web-design-" + key + "." + ext, kits[key]);
        attachments.push({ file: ids[key] });
      }
      const videoFile = await file(m.filename, m.k + " · " + m.title, m);
      const week = Number(m.k[0]);
      const lesson = await db.create({
        collection: "lessons",
        draft: true,
        overrideAccess: true,
        context,
        data: {
          title: m.k + " · " + m.title,
          slug,
          description:
            m.title +
            " · " +
            Math.floor(m.d / 60) +
            ":" +
            String(Math.floor(m.d % 60)).padStart(2, "0"),
          course: course.id,
          module: "Week " + week + " · " + modules[week - 1],
          position: n,
          preview: false,
          reviewStatus: "draft",
          _status: "draft",
          attachments,
          videoFile,
        },
      });
      console.log("Private lesson", m.k, lesson.id, attachments.length);
      ready.add(n);
    }
    if (ready.size === 40 || !process.argv.includes("--wait")) break;
    await new Promise((resolve) => setTimeout(resolve, 10000));
  }
  console.log("Ready", ready.size);
  if (ready.size !== 40) throw Error("Incomplete staging");
} finally {
  await shutdown(db);
}
