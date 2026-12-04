import { getCMS } from "@/lib/payload";
import { validPaystackSignature } from "@/lib/security";
import { confirmPayment, reconcileRefund } from "@/services/commerce";
import { DomainError } from "@/lib/domain";
import { readRequestBytes } from "@/lib/request-body";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    const raw = await readRequestBytes(request, 200000);
    if (!validPaystackSignature(raw, request.headers))
      return new Response("Invalid signature", { status: 401 });
    let event: any;
    try {
      event = JSON.parse(raw.toString("utf8"));
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }
    if (
      !event ||
      typeof event.event !== "string" ||
      !event.data ||
      typeof event.data !== "object"
    )
      return new Response("Invalid event", { status: 400 });
    if (
      event.event === "charge.success" &&
      typeof event.data?.reference === "string"
    )
      await confirmPayment(await getCMS(), event.data.reference);
    if (
      event.event === "refund.processed" &&
      (typeof event.data?.id === "number" || typeof event.data?.id === "string")
    )
      await reconcileRefund(await getCMS(), event.data.id);
    return Response.json({ received: true });
  } catch (error) {
    if (error instanceof DomainError && error.status === 413)
      return new Response("Request too large", { status: 413 });
    if (error instanceof DomainError && error.status === 404)
      return Response.json({ received: true });
    console.error("Payment webhook processing failed.");
    return new Response("Please retry", { status: 500 });
  }
}
