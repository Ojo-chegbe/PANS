import { DomainError } from "./domain";
import { assertPaymentsConfigured } from "./payment-config";

export class PaystackError extends DomainError {
  constructor(public providerStatus: number) {
    super(
      "The payment service could not complete this request. Check your existing order before trying again.",
      502,
    );
  }
}

export async function paystack(
  endpoint: string,
  method = "GET",
  body?: unknown,
) {
  assertPaymentsConfigured();
  let response: Response;
  try {
    response = await fetch("https://api.paystack.co" + endpoint, {
      method,
      headers: {
        Authorization: "Bearer " + process.env.PAYSTACK_SECRET_KEY,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
      redirect: "error",
    });
  } catch {
    throw new DomainError(
      "The payment service did not respond. Check your existing order before trying again; your payment may still be processing.",
      502,
    );
  }
  let result: any;
  try {
    result = await response.json();
  } catch {
    throw new PaystackError(response.status);
  }
  if (
    !response.ok ||
    result?.status !== true ||
    result.data === undefined ||
    result.data === null
  )
    throw new PaystackError(response.status);
  return result.data;
}
