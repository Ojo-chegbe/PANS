import { getCMS, getSession } from "@/lib/payload";
import { isStaff } from "@/lib/domain";
import { learningReport, history } from "@/services/learning-report";
export async function GET(request: Request) {
  const user = await getSession();
  const headers = { "Cache-Control": "private, no-store" };
  if (!user || !isStaff(user))
    return new Response(null, { status: 403, headers });
  const params = new URL(request.url).searchParams,
    preview = params.get("preview") === "1",
    owner = Number(params.get("student")),
    page = Number(params.get("page") || "1");
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(owner) ||
    owner < 0
  )
    return new Response(null, { status: 400, headers });
  const db = await getCMS();
  return Response.json(
    owner
      ? await history(db, user, owner, preview, page)
      : await learningReport(db, user, preview),
    { headers },
  );
}
