import type { Payload } from "payload";

/** Anonymous visitors do not need to initialize the CMS to check a session. */
export async function requestSession(
  headers: Headers,
  getCMS: () => Promise<Payload>,
) {
  if (!headers.get("cookie")?.trim() && !headers.get("authorization")?.trim())
    return null;
  const payload = await getCMS();
  // Use the same configured authentication strategies as payload.auth. The full
  // admin permission matrix is unused here. Document access still runs on reads.
  if (!payload.authStrategies?.length)
    return (await payload.auth({ headers })).user;
  const { createLocalReq, executeAuthStrategies } = await import("payload");
  const req = await createLocalReq({ req: { headers } }, payload);
  const { user } = await executeAuthStrategies({
    headers,
    req,
    payload,
    canSetHeaders: false,
  });
  return user;
}
