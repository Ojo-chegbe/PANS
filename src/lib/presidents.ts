import type { Leadership } from "@/payload-types";

export const presidentialArchiveSelect = {
  slug: true,
  session: true,
  president: true,
  description: true,
  image: true,
  verified: true,
  executives: true,
} as const;

export type PresidentialRecord = Pick<
  Leadership,
  "id" | keyof typeof presidentialArchiveSelect
>;

export function presidentPath(slug: string) {
  return `/presidents/${slug}`;
}

export function fullSession(session: string) {
  const match = /^(\d{4})\/(\d{2})$/.exec(session);
  if (!match) return session;
  const end = String(Number(match[1]) + 1);
  return end.endsWith(match[2]) ? `${match[1]}/${end}` : session;
}
