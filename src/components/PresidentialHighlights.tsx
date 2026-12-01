import Link from "next/link";
import { MediaImage } from "./MediaImage";
import { mediaURL } from "@/lib/media";
import {
  fullSession,
  presidentPath,
  type PresidentialRecord,
} from "@/lib/presidents";

export function PresidentialHighlights({
  records,
  heading,
  level = 2,
}: {
  records: PresidentialRecord[];
  heading: string;
  level?: 2 | 3;
}) {
  const profiles = records
    .filter((record) => record.president?.trim() && mediaURL(record.image))
    .slice(0, 3);

  if (!profiles.length) return null;

  const Heading = level === 3 ? "h3" : "h2";
  return (
    <div className="presidents-highlights">
      <Heading>{heading}</Heading>
      <ul className="presidents-highlight-grid">
        {profiles.map((record) => (
          <li key={record.id}>
            <Link href={presidentPath(record.slug)} className="president-card">
              <div className="president-card-portrait">
                {typeof record.image === "object" && (
                  <MediaImage
                    image={record.image}
                    alt=""
                    sizes="(max-width: 560px) 36vw, (max-width: 1080px) 26vw, 240px"
                  />
                )}
              </div>
              <div className="president-card-text">
                <p className="president-label">
                  {fullSession(record.session)}
                  {!record.verified && (
                    <span className="president-card-status">Provisional</span>
                  )}
                </p>
                <span className="president-card-name">{record.president}</span>
                <span className="president-card-action">Read profile</span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
