import { readFile } from "node:fs/promises";
import { getPayload } from "payload";
import type { Leadership } from "../src/payload-types";
import { slugify } from "../src/lib/domain";
import { fullSession } from "../src/lib/presidents";
import { shutdown } from "./shutdown";

const submissions: {
  name: string;
  session: string;
  portrait: string;
  verified: boolean;
  description: string;
  bio: [string, string[]][];
  achievements: string[];
}[] = [
  {
    name: "Pharm. Dr. Gideon Rambong",
    session: "2023/24",
    portrait: "gideon-rambong.webp",
    verified: true,
    description:
      "Public health pharmacist, humanitarian, and founder of the Gideon Rambong Foundation.",
    bio: [
      [
        "Biography",
        [
          "Originally from Langtang North, Plateau State, Gideon Rambong earned his Doctor of Pharmacy (PharmD) at the University of Jos. He became president of PANS UNIJOS while in his 500 level.",
          "For Rambong, student leadership meant representing pharmacy students and advocating for their welfare. He describes collaboration, responsibility, and building structures that can sustain progress across administrations as values that guided him.",
        ],
      ],
      [
        "Work beyond PANS",
        [
          "In May 2022, he founded the Gideon Rambong Foundation to support underserved communities through education, health, and poverty alleviation. In his submitted citation, he reports that the foundation reached more than 850 children in schools and orphanages. He also runs Thread & Gold Clothing and has professional interests in public health, supply chain, healthcare delivery, and community development.",
        ],
      ],
      [
        "Lessons from office",
        [
          "Balancing students’ interests, institutional expectations, and the association’s resources taught him the value of communication, teamwork, and planning. He encourages future PANS presidents to build inclusive teams, document their decisions, and prioritise initiatives that can be sustained after their tenure. He welcomes opportunities to mentor emerging pharmacy student leaders.",
        ],
      ],
    ],
    achievements: [
      "Launched the administration’s Holistic Service agenda.",
      "Worked to improve student–lecturer relationships.",
      "Launched the first association magazine in five years.",
      "Organised the annual PANS Week.",
      "Held the first dinner and awards ceremony in five years.",
      "Organised medical outreach, a blood drive, and a health walk.",
      "Took part in the National Medical Research Conference and PANS National Convention.",
      "Renovated the faculty’s student restrooms.",
      "Organised the PANS Football League.",
      "Built partnerships and secured sponsorships from organisations and individuals.",
      "Supported professional advocacy development.",
    ],
  },
  {
    name: "Pharm. Obute A. Obute",
    session: "2019/20",
    portrait: "obute-a-obute.webp",
    verified: false,
    description:
      "The first unopposed president of PANS UNIJOS, Obute led the 2019/2020 administration and hosted its first Outstanding Leadership Course.",
    bio: [
      [
        "Biography",
        [
          "Pharm. Obute A. Obute served as president of PANS UNIJOS in the 2019/2020 academic session. His administration represented the chapter at the national level, improved faculty facilities, and organised student events.",
        ],
      ],
      ["Contact", ["Phone: 08096849374", "Facebook: Obute A. Obute"]],
    ],
    achievements: [
      "Became the first president to use the official University of Jos Coaster bus, which seats more than 30 students, for the PANS National Conference in Sokoto in 2019.",
      "Became the first unopposed president of PANS UNIJOS.",
      "Organised the first Outstanding Leadership Course (OLC), a national programme that hosted students from three universities, including Ahmadu Bello University (ABU) and Bayero University Kano (BUK).",
      "Secured three positions on the PANS National Executive Council: NLO, Mr & Mrs PANS, and Welfare Secretary (North Central).",
      "Refurbished the faculty toilets by replacing seated toilets with squat toilets.",
      "Refurbished the park outside the faculty.",
      "Organised the first PANS Week, which featured cultural troupes from three states, a cooking competition, and the first movie night at the University of Jos.",
      "Organised a PANS dinner attended by the Plateau State Commissioner for Health and the Permanent Secretary of the Plateau State Ministry of Health.",
      "Presented more than 50 awards to PANS members and staff at the end-of-tenure awards night.",
    ],
  },
  {
    name: "Dakup Damian Dyemashik",
    session: "2018/19",
    portrait: "dakup-damian-dyemashik.webp",
    verified: false,
    description:
      "His administration worked on staff–student relations, construction of the PANS secretariat, and the cost of forms for aspirants.",
    bio: [
      [
        "Biography",
        [
          "Dakup Damian Dyemashik served as president of PANS UNIJOS. His submitted notes place his tenure in the 2018/2019 academic session. The session is awaiting confirmation.",
          "His administration worked to rebuild the relationship between staff and students. It also advanced construction of the PANS secretariat from the foundation to lintel level and reduced the cost of forms for aspirants during his tenure.",
        ],
      ],
    ],
    achievements: [
      "Worked to rebuild staff–student relationships.",
      "Advanced the PANS secretariat from foundation to lintel level.",
      "Reduced the cost of forms for aspirants that year.",
    ],
  },
];

function block(text: string, heading = false) {
  return {
    type: heading ? "heading" : "paragraph",
    ...(heading ? { tag: "h2" } : {}),
    format: "",
    indent: 0,
    version: 1,
    direction: "ltr",
    children: [
      {
        type: "text",
        detail: 0,
        format: 0,
        mode: "normal",
        style: "",
        text,
        version: 1,
      },
    ],
  };
}

function normaliseName(name: string) {
  return name
    .toLowerCase()
    .replace(/^(?:(?:pharm|dr)\.?\s+)*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

const apply = process.argv.includes("--apply");
const session = process.argv
  .slice(2)
  .find((argument) => !argument.startsWith("--"));
const selectedSubmissions = session
  ? submissions.filter(
      (submission) =>
        session === submission.session ||
        session === fullSession(submission.session),
    )
  : submissions;
if (!selectedSubmissions.length) {
  throw new Error(`No president submission found for ${session}`);
}
const { default: configPromise } = await import("../src/payload.config");
const config = await configPromise;
if (
  process.env.DATABASE_URL &&
  new URL(process.env.DATABASE_URL).hostname.endsWith(".neon.tech")
) {
  const initialise = config.db.init;
  config.db.init = (args) => {
    const adapter = initialise(args);
    if ("poolOptions" in adapter && adapter.poolOptions) {
      const poolOptions = adapter.poolOptions as {
        connectionTimeoutMillis: number;
      };
      poolOptions.connectionTimeoutMillis = 75_000;
    }
    return adapter;
  };
}
const payload = await getPayload({
  config,
  disableOnInit: true,
});
const context = { system: true };

try {
  const plan = [];
  for (const submission of selectedSubmissions) {
    const result = await payload.find({
      collection: "leadership",
      where: {
        session: { in: [submission.session, fullSession(submission.session)] },
      },
      limit: 2,
      depth: 0,
      overrideAccess: true,
    });
    const current = result.docs[0];
    if (
      result.docs.length > 1 ||
      (current?.president?.trim() &&
        normaliseName(current.president) !== normaliseName(submission.name))
    ) {
      throw new Error(`Conflicting archive record for ${submission.session}`);
    }
    if (current) {
      const latest = await payload.findByID({
        collection: "leadership",
        id: current.id,
        depth: 0,
        draft: true,
        overrideAccess: true,
      });
      if (current._status !== "published" || latest._status !== "published") {
        throw new Error(
          `Review the existing draft for ${submission.session} before importing`,
        );
      }
    }
    const file = await readFile(
      new URL(
        `../src/data/president-portraits/${submission.portrait}`,
        import.meta.url,
      ),
    );
    plan.push({ submission, current, file });
  }

  for (const { submission, current, file } of plan) {
    const slug = current?.slug || slugify(submission.session);
    const action = current ? "Update" : "Create";
    if (!apply) {
      console.log(
        `Would ${action.toLowerCase()} /presidents/${slug} for ${submission.name}`,
      );
      continue;
    }
    let image = current?.image;
    if (image == null) {
      const filename = `president-${submission.portrait}`;
      const existing = await payload.find({
        collection: "media",
        where: { filename: { equals: filename } },
        limit: 1,
        depth: 0,
        overrideAccess: true,
      });
      const media =
        existing.docs[0] ??
        (await payload.create({
          collection: "media",
          data: { alt: `Portrait of ${submission.name}` },
          file: {
            data: file,
            name: filename,
            mimetype: "image/webp",
            size: file.length,
          },
          overrideAccess: true,
          context,
        }));
      image = media.id;
    }

    const content = current?.content ?? {
      root: {
        type: "root",
        format: "",
        indent: 0,
        version: 1,
        direction: "ltr",
        children: submission.bio.flatMap(([heading, paragraphs]) => [
          block(heading, true),
          ...paragraphs.map((paragraph) => block(paragraph)),
        ]),
      },
    };
    const description = current?.content
      ? current.description
      : submission.description;
    const data = {
      president:
        current?.content && current.president
          ? current.president
          : submission.name,
      verified: current?.verified || submission.verified,
      image,
      description,
      content: content as Leadership["content"],
      achievements: current?.achievements?.length
        ? current.achievements
        : submission.achievements.map((text) => ({ text })),
      executives: current?.executives?.length
        ? current.executives
        : [{ name: submission.name, position: "President" }],
      _status: "published" as const,
      reviewStatus: "approved" as const,
    };
    const existingMatches =
      current?.president === data.president &&
      current.verified === data.verified &&
      current.image === data.image &&
      current.description === data.description &&
      current.content &&
      current.achievements?.length &&
      current.executives?.length;
    if (!existingMatches) {
      if (current) {
        await payload.update({
          collection: "leadership",
          id: current.id,
          data,
          depth: 0,
          overrideAccess: true,
          context,
        });
      } else {
        await payload.create({
          collection: "leadership",
          data: {
            ...data,
            session: submission.session,
            slug,
            title: `${submission.session} Leadership`,
          },
          depth: 0,
          overrideAccess: true,
          context,
        });
      }
    }
    const result = await payload.find({
      collection: "leadership",
      where: { slug: { equals: slug } },
      limit: 1,
      depth: 1,
      overrideAccess: false,
    });
    const record = result.docs[0];
    if (
      record?.president !== data.president ||
      !record.content ||
      !record.image ||
      record.verified !== data.verified ||
      !record.achievements?.length
    ) {
      throw new Error(
        `Public profile verification failed for ${submission.name}`,
      );
    }
    console.log(`Verified ${submission.name} at /presidents/${slug}`);
  }
} finally {
  await shutdown(payload);
}
