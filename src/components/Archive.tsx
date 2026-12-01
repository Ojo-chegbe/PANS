"use client";
import Link from "next/link";
import { useId, useState } from "react";
import {
  fullSession,
  presidentPath,
  type PresidentialRecord,
} from "@/lib/presidents";

type ArchiveRecord = Pick<
  PresidentialRecord,
  "id" | "slug" | "session" | "president" | "verified" | "executives"
>;

export function Archive({
  records,
  presidential = false,
  linkPresidentProfiles = presidential,
  initialLimit = 6,
}: {
  records: ArchiveRecord[];
  presidential?: boolean;
  linkPresidentProfiles?: boolean;
  initialLimit?: number;
}) {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(initialLimit);
  const tokens = query
    .toLowerCase()
    .split(/[\s/-]+/)
    .filter(Boolean);
  const filtered = records.filter((record) => {
    const searchText = [
      record.session,
      fullSession(record.session),
      record.president,
      ...(!presidential
        ? (record.executives || []).map(
            (person) => person.name + " " + person.position,
          )
        : []),
    ]
      .join(" ")
      .toLowerCase();
    return tokens.every((token) => searchText.includes(token));
  });
  return (
    <>
      <div
        className="archive-search"
        role="search"
        aria-label={presidential ? "Presidents" : "Leadership archive"}
      >
        <label className="sr-only" htmlFor={searchId}>
          Search by name or session
        </label>
        <input
          id={searchId}
          type="search"
          value={query}
          placeholder="Search by name or session"
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(initialLimit);
          }}
        />
      </div>
      <p className="archive-note">
        {presidential
          ? "The directory includes sessions still awaiting a president’s name."
          : "Our archive is growing; unverified records are marked as awaiting details."}
      </p>
      {Boolean(filtered.length) && (
        <div className="archive-list">
          {filtered.slice(0, limit).map((record) => {
            const name = record.president?.trim();
            const rowClass =
              "archive-row" + (presidential ? " presidential-archive-row" : "");
            const cells = (
              <>
                <span
                  className={
                    "archive-avatar" + (!record.verified ? " pending" : "")
                  }
                  aria-hidden="true"
                >
                  {name
                    ? name
                        .split(/\s+/)
                        .slice(0, 3)
                        .map((part) => part[0])
                        .join("")
                    : "—"}
                </span>
                <span className="tenure">
                  {presidential ? fullSession(record.session) : record.session}
                </span>
                <span className="name">{name || "Record to be added"}</span>
                <span className="role">
                  {presidential && !name ? "Awaiting details" : "President"}
                </span>
              </>
            );
            if (presidential && !name) {
              return (
                <div key={record.id} className={rowClass}>
                  {cells}
                </div>
              );
            }
            return (
              <Link
                className={rowClass}
                key={record.id}
                href={
                  linkPresidentProfiles && name
                    ? presidentPath(record.slug)
                    : `/legacy/${record.slug}`
                }
              >
                {cells}
              </Link>
            );
          })}
        </div>
      )}
      {!filtered.length && (
        <p className="empty-state">No records match your search.</p>
      )}
      <div className="archive-pagination">
        <span aria-live="polite">
          Showing {Math.min(limit, filtered.length)} of {filtered.length}{" "}
          {presidential ? "sessions" : "records"}
        </span>
        {limit < filtered.length && (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setLimit(limit + initialLimit)}
          >
            Show more {presidential ? "sessions" : "records"}
          </button>
        )}
      </div>
    </>
  );
}
