import { redirect } from "next/navigation";
import { getSession } from "@/lib/payload";
import { PaymentConfirmation } from "@/components/PaymentConfirmation";
import { PageIntro } from "@/components/Content";
import Link from "next/link";
export const metadata = {
  title: "Confirm your payment",
  robots: { index: false, follow: false },
};
export default async function PaymentReturn({
  searchParams,
}: {
  searchParams: Promise<{ reference?: string; trxref?: string }>;
}) {
  const query = await searchParams;
  const candidate = query.reference || query.trxref;
  const reference =
    typeof candidate === "string" &&
    /^PANS-[a-zA-Z0-9_-]{5,190}$/.test(candidate)
      ? candidate
      : undefined;
  if (!(await getSession()))
    redirect(
      "/sign-in?next=" +
        encodeURIComponent(
          "/payment/return?reference=" + encodeURIComponent(reference || ""),
        ),
    );
  return (
    <div className="auth-shell">
      <div className="narrow">
        <PageIntro
          title="Let's confirm your order."
          description="We check your payment securely before making your purchases available."
        />
        <div className="surface">
          {reference ? (
            <PaymentConfirmation reference={reference} />
          ) : (
            <p className="form-note">No payment reference was provided.</p>
          )}
          <div className="form-links">
            <Link href="/account/orders">View your orders</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
