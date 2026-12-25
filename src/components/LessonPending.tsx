"use client";
import { useLinkStatus } from "next/link";
export function LessonPending() {
  const { pending } = useLinkStatus();
  return pending ? (
    <span role="status" className="lesson-pending">
      {" "}
      Loading…
    </span>
  ) : null;
}
