import { headers } from "next/headers";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { redirect } from "next/navigation";
import { safeNext } from "./domain";
import type { RecordData } from "./domain";
import { requestSession } from "./request-session";
import { PUBLIC_HUB_TAG, SITE_SETTINGS_TAG } from "./site-cache";
export { mediaURL } from "./media";

// Keep database drivers, the CMS schema and the upload stack off the startup
// path for pages that can use cached public settings without accessing the CMS.
export const getCMS = cache(async () => {
  const [{ getPayload }, { default: config }] = await Promise.all([
    import("payload"),
    import("@payload-config"),
  ]);
  return getPayload({ config });
});
export const getSession = cache(async () =>
  requestSession(await headers(), getCMS),
);
export async function requireSession() {
  const user = await getSession();
  if (!user) {
    const path = safeNext((await headers()).get("x-pans-path") || "/account");
    redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  }
  return user;
}
export async function list(
  collection: string,
  options: Record<string, unknown> = {},
) {
  const payload = await getCMS();
  return await payload.find({
    collection: collection as any,
    depth: 1,
    limit: 24,
    overrideAccess: false,
    ...options,
  } as any);
}
export const bySlug = cache(
  async (collection: string, slug: string, user?: any) => {
    const result = await list(collection, {
      where: { slug: { equals: slug } },
      pagination: false,
      limit: 1,
      user,
    });
    return result.docs[0] as RecordData | undefined;
  },
);
async function readSettings() {
  const payload = await getCMS();
  return payload.findGlobal({
    slug: "settings",
    depth: 0,
    overrideAccess: false,
  });
}
// Settings contain public navigation/contact text, no user state or expiring
// media links. Admin saves invalidate this cache; CLI changes expire in a minute.
const cachedSettings = unstable_cache(readSettings, ["pans-site-settings-v1"], {
  tags: [SITE_SETTINGS_TAG],
  revalidate: 60,
});
export const settings = cache(async function settings() {
  return cachedSettings();
});
export async function pageIntro(
  key: string,
  fallback: { title: string; eyebrow?: string; description?: string },
) {
  const site = await settings();
  const configured = site.pageIntros?.find((item) => item.key === key);
  return {
    ...fallback,
    ...(configured
      ? {
          title: configured.title,
          eyebrow: configured.eyebrow || fallback.eyebrow,
          description: configured.description || fallback.description,
        }
      : {}),
  };
}

// Only anonymous, unfiltered catalogue pages use this shared cache.
export const publicListing = unstable_cache(
  async (collection: string, sort: string, limit: number) =>
    list(collection, {
      select: { content: false },
      where: {},
      sort,
      limit,
      page: 1,
    }),
  ["pans-list-v1"],
  { tags: [PUBLIC_HUB_TAG], revalidate: 30 },
);

// Keep the public sales card small. Never store the visitor's grant, draft
// content or a signed file URL here.
const designCard = unstable_cache(
  async () => {
    const db = await getCMS();
    const product = (
      await db.find({
        collection: "products",
        where: { slug: { equals: "web-design" } },
        overrideAccess: false,
        depth: 0,
        limit: 1,
        pagination: false,
        select: {
          title: true,
          price: true,
          course: true,
          type: true,
          salesOpen: true,
          seo: true,
          description: true,
        },
      })
    ).docs[0];
    if (!product || product.type !== "course" || !product.course) return null;
    const course =
      typeof product.course === "object" ? product.course.id : product.course;
    const ready =
      product.salesOpen !== false &&
      !!(
        await db.find({
          collection: "lessons",
          where: {
            and: [
              { course: { equals: course } },
              { _status: { equals: "published" } },
              { reviewStatus: { equals: "approved" } },
            ],
          },
          overrideAccess: true,
          limit: 1,
          pagination: false,
          depth: 0,
          select: { position: true },
        })
      ).docs.length;
    return { ...product, course, ready };
  },
  ["pans-design-card-v1"],
  { tags: [PUBLIC_HUB_TAG], revalidate: 30 },
);
export const publicDetail = cache(
  async (collection: string, slug: string): Promise<RecordData | undefined> => {
    if (collection === "products" && slug === "web-design") {
      const card = await designCard();
      if (card) return card;
    }
    return bySlug(collection, slug);
  },
);
