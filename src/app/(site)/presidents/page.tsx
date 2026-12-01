import type { Metadata } from "next";
import Link from "next/link";
import { Archive } from "@/components/Archive";
import { PageIntro } from "@/components/Content";
import { PresidentialHighlights } from "@/components/PresidentialHighlights";
import { getCMS } from "@/lib/payload";
import { presidentialArchiveSelect } from "@/lib/presidents";

export const metadata: Metadata = {
  title: "Presidents",
  description:
    "Meet the presidents of PANS UNIJOS and explore the association’s leadership history by academic session.",
};

export default async function PresidentsPage() {
  const payload = await getCMS();
  const result = await payload.find({
    collection: "leadership",
    select: presidentialArchiveSelect,
    sort: "-session",
    pagination: false,
    depth: 1,
    overrideAccess: false,
  });

  return (
    <div className="wrap page-shell">
      <div className="presidents-intro">
        <PageIntro
          title="Presidents"
          eyebrow="PANS UNIJOS presidential archive"
          description="Meet the student leaders who served PANS UNIJOS and explore what their administrations built."
        />
        <a className="quiet-link" href="#presidential-roll">
          Browse by session
        </a>
      </div>
      <PresidentialHighlights
        records={result.docs}
        heading="President profiles"
      />
      <section
        className="presidents-roll"
        id="presidential-roll"
        aria-labelledby="presidential-roll-title"
      >
        <div className="presidents-roll-heading">
          <h2 id="presidential-roll-title">Presidents by session</h2>
          <Link className="quiet-link" href="/legacy">
            Leadership archive
          </Link>
        </div>
        <Archive records={result.docs} presidential initialLimit={12} />
      </section>
    </div>
  );
}
