import { getCMS, getSession } from "@/lib/payload";
import { checkOrigin } from "@/lib/security";
import { DomainError } from "@/lib/domain";
import { readRequestBytes } from "@/lib/request-body";
import { saveLearning } from "@/services/learning";
import { ZodError } from "zod";
const headers = { "Cache-Control": "private, no-store" };
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const user = await getSession();
    if (!user) throw new DomainError("Sign in again to save progress.", 401);
    const input = JSON.parse(
      (await readRequestBytes(request, 4096)).toString("utf8"),
    );
    return Response.json(await saveLearning(await getCMS(), user, input), {
      headers,
    });
  } catch (e) {
    const status =
      e instanceof DomainError
        ? e.status
        : e instanceof SyntaxError || e instanceof ZodError
          ? 400
          : 500;
    return Response.json(
      {
        message:
          e instanceof DomainError
            ? e.message
            : status === 400
              ? "Invalid learning record."
              : "Save failed. Try again.",
      },
      { status, headers },
    );
  }
}
