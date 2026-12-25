import { assert } from "./domain";

export function paymentMode(): "test" | "live" {
  return process.env.PAYSTACK_MODE === "live" ? "live" : "test";
}

/** No credentials or provider responses are returned to the browser. */
export function paymentConfigurationError(): string | undefined {
  const mode = process.env.PAYSTACK_MODE || "test";
  if (!["test", "live"].includes(mode))
    return "Set PAYSTACK_MODE to test or live.";
  if (mode === "test" && process.env.VERCEL_ENV === "production")
    return "Test transactions cannot grant access on the production site.";
  if (
    !process.env.PAYSTACK_SECRET_KEY?.startsWith(`sk_${mode}_`) &&
    !(
      mode === "test" && process.env.PAYSTACK_SECRET_KEY?.startsWith("rk_test_")
    )
  )
    return "Configure a Paystack secret key for the selected payment mode.";
  if (
    mode === "live" &&
    (process.env.NODE_ENV !== "production" ||
      !/^postgres(?:ql)?:\/\//.test(process.env.DATABASE_URL || ""))
  )
    return "Live payments require a production runtime and PostgreSQL.";
  try {
    const url = new URL(
      process.env.NEXT_PUBLIC_SERVER_URL || "http://localhost:3000",
    );
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    )
      return "The application URL must be an origin without credentials, a path, or query parameters.";
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      url.protocol !== "https:" &&
      !(mode === "test" && loopback && url.protocol === "http:")
    )
      return "Payments require HTTPS; test mode also supports HTTP on loopback.";
    if (
      mode === "live" &&
      (loopback || process.env.PAYSTACK_LIVE_ENABLED !== "1")
    )
      return "Live payments require a public HTTPS origin and explicit activation.";
  } catch {
    return "Configure a valid application origin for payment callbacks.";
  }
}

export function assertPaymentsConfigured() {
  assert(
    !paymentConfigurationError(),
    "Online payments are not available yet. Your basket has been kept.",
    503,
  );
}

export function assertOrderPaymentMode(order: {
  id?: number;
  reference?: unknown;
}) {
  assert(
    typeof order.reference === "string",
    "The order payment environment could not be verified.",
    409,
  );
  const mode = order.reference.match(/^PANS-(test|live)-/)?.[1];
  // Before mode-labelled references, this project only supported local test orders.
  assert(
    (mode || "test") === paymentMode(),
    "This order belongs to a different payment environment. Please contact PANS.",
    409,
  );
}

export function assertProviderMode(data: { domain?: string }) {
  assert(
    data.domain === paymentMode(),
    "The payment environment could not be verified.",
    409,
  );
}

export function paystackCheckoutURL(value: unknown): string {
  let url: URL | undefined;
  try {
    if (typeof value === "string") url = new URL(value);
  } catch {}
  assert(
    url &&
      url.protocol === "https:" &&
      url.hostname === "checkout.paystack.com" &&
      !url.username &&
      !url.password &&
      !url.port,
    "The payment service returned an invalid checkout address.",
    502,
  );
  return url.href;
}
