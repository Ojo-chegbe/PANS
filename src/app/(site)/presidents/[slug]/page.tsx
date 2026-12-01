import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Body, PageIntro } from "@/components/Content";
import { MediaImage } from "@/components/MediaImage";
import { mediaURL } from "@/lib/media";
import { getCMS } from "@/lib/payload";
import { fullSession, presidentPath } from "@/lib/presidents";

const getPresident = cache(async (slug: string) => {
  const payload = await getCMS();
  const result = await payload.find({
    collection: "leadership",
    where: { slug: { equals: slug } },
    limit: 1,
    depth: 1,
    overrideAccess: false,
  });
  const record = result.docs[0];
  return record?.president?.trim() ? record : undefined;
});

type ProfileProps = { params: Promise<{ slug: string }> };

export async function generateMetadata({
  params,
}: ProfileProps): Promise<Metadata> {
  const { slug } = await params;
  const record = await getPresident(slug);
  if (!record) return { title: "President not found" };
  return {
    title: record.president,
    description: record.description,
    alternates: { canonical: presidentPath(record.slug) },
    robots: record.seo?.noIndex ? { index: false, follow: false } : undefined,
  };
}

export default async function PresidentProfile({ params }: ProfileProps) {
  const { slug } = await params;
  const record = await getPresident(slug);
  if (!record) notFound();

  const hasPortrait =
    typeof record.image === "object" && mediaURL(record.image);

  return (
    <article className="wrap page-shell">
      <Link className="back-link" href="/presidents">
        All presidents
      </Link>
      <div
        className={
          "president-profile-header" + (hasPortrait ? " has-portrait" : "")
        }
      >
        <div>
          <PageIntro
            title={record.president || record.title}
            eyebrow={`PANS UNIJOS President ? ${fullSession(record.session)}`}
            description={record.content ? record.description : undefined}
          />
          {!record.verified && (
            <p className="president-status">Historical record under review</p>
          )}
        </div>
        {hasPortrait && typeof record.image === "object" && (
          <div className="president-profile-portrait">
            <MediaImage
              image={record.image}
              alt={record.image?.alt || ""}
              loading="eager"
              fetchPriority="high"
              sizes="(max-width: 700px) 80vw, 360px"
            />
          </div>
        )}
      </div>
      <div className="president-profile-body">
        <div className="president-bio">
          {record.content ? (
            <Body data={record.content} />
          ) : (
            <div className="prose">
              <h2>Biography</h2>
              <p>
                The archive has yet to receive a biography for this session.
              </p>
            </div>
          )}
          {record.vision && (
            <section className="prose president-vision">
              <h2>Vision</h2>
              <p>{record.vision}</p>
            </section>
          )}
        </div>
        <aside className="president-record" aria-label="Presidential record">
          {Boolean(record.achievements?.length) && (
            <>
              <h2>From the administration</h2>
              <ul>
                {record.achievements?.map((achievement, index) => (
                  <li key={achievement.id || index}>{achievement.text}</li>
                ))}
              </ul>
            </>
          )}
          <Link className="quiet-link" href={`/legacy/${record.slug}`}>
            View the session record
          </Link>
        </aside>
      </div>
    </article>
  );
}
