"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

export function PaymentConfirmation({ reference }: { reference: string }) {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("Checking your payment securely…");
  const active = useRef(false);
  useEffect(() => {
    let disposed = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check(count: number) {
      if (disposed) return;
      active.current = true;
      setBusy(true);
      try {
        const response = await fetch("/api/hub/verify-payment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reference }),
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(20000),
          ]),
          cache: "no-store",
        });
        const data = await response.json();
        if (disposed) return;
        if (
          response.ok &&
          typeof data.redirect === "string" &&
          /^\/account\/orders\/\d+$/.test(data.redirect)
        ) {
          router.replace(data.redirect);
          router.refresh();
          return;
        }
        setMessage(
          data.message ||
            "We could not confirm your payment. Check your order before paying again.",
        );
        if (response.status === 409 && data.retryable === true && count < 3) {
          timer = setTimeout(() => check(count + 1), 4000);
          return;
        }
      } catch {
        if (disposed) return;
        setMessage(
          "We could not reach the payment service. Your payment may still be processing. Check your order before paying again.",
        );
      }
      active.current = false;
      setBusy(false);
    }
    // Deferring allows React's development effect cleanup to cancel the first run.
    timer = setTimeout(() => check(0), 0);
    return () => {
      disposed = true;
      active.current = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [reference, attempt, router]);
  return (
    <div aria-busy={busy}>
      <p className="form-feedback" role="status" aria-live="polite">
        {message}
      </p>
      <button
        className="btn-primary"
        disabled={busy}
        onClick={() => {
          if (!active.current) setAttempt((value) => value + 1);
        }}
      >
        {busy ? "Checking payment…" : "Check payment again"}
      </button>
    </div>
  );
}
