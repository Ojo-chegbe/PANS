import test from "node:test";
import assert from "node:assert/strict";
import {
  paymentConfigurationError,
  assertOrderPaymentMode,
  assertProviderMode,
  paystackCheckoutURL,
} from "../src/lib/payment-config";
import { paystack } from "../src/lib/paystack";
import { readRequestBytes } from "../src/lib/request-body";

function configure() {
  const names = [
    "PAYSTACK_MODE",
    "PAYSTACK_SECRET_KEY",
    "PAYSTACK_LIVE_ENABLED",
    "NEXT_PUBLIC_SERVER_URL",
    "DATABASE_URL",
    "NODE_ENV",
  ];
  const original = names.map((name) => process.env[name]);
  process.env.PAYSTACK_MODE = "test";
  process.env.PAYSTACK_SECRET_KEY = "sk_test_isolated";
  process.env.PAYSTACK_LIVE_ENABLED = "0";
  process.env.NEXT_PUBLIC_SERVER_URL = "http://localhost:3000";
  return () =>
    names.forEach((name, i) => {
      if (original[i] === undefined) delete process.env[name];
      else process.env[name] = original[i];
    });
}

test("live payments require a matching key, explicit activation, and public HTTPS", () => {
  const restore = configure();
  try {
    assert.equal(paymentConfigurationError(), undefined);
    process.env.PAYSTACK_SECRET_KEY = "sk_live_isolated";
    assert.ok(paymentConfigurationError());
    process.env.PAYSTACK_MODE = "live";
    assert.ok(paymentConfigurationError());
    process.env.PAYSTACK_LIVE_ENABLED = "1";
    assert.ok(paymentConfigurationError());
    process.env.NEXT_PUBLIC_SERVER_URL = "https://pans.example";
    Object.assign(process.env, { NODE_ENV: "production" });
    process.env.DATABASE_URL = "postgresql://localhost/pans_isolated_test";
    assert.equal(paymentConfigurationError(), undefined);
    assert.throws(() =>
      assertOrderPaymentMode({ reference: "PANS-test-example" }),
    );
    assert.throws(() =>
      assertOrderPaymentMode({ reference: "PANS-legacy-example" }),
    );
    assert.throws(() => assertProviderMode({ domain: "test" }));
    assert.throws(() => assertProviderMode({}));
    assert.doesNotThrow(() =>
      assertOrderPaymentMode({ reference: "PANS-live-example" }),
    );
    for (const url of [
      "http://pans.example",
      "https://localhost",
      "https://name:password@pans.example",
      "https://pans.example/path",
      "https://pans.example?next=x",
    ]) {
      process.env.NEXT_PUBLIC_SERVER_URL = url;
      assert.ok(paymentConfigurationError(), url);
    }
  } finally {
    restore();
  }
});

test("checkout redirects allow only the exact HTTPS Paystack checkout origin", () => {
  assert.equal(
    paystackCheckoutURL("https://checkout.paystack.com/test"),
    "https://checkout.paystack.com/test",
  );
  for (const url of [
    "javascript:alert(1)",
    "http://checkout.paystack.com/test",
    "https://checkout.paystack.com.attacker.test/test",
    "https://checkout.paystack.com@attacker.test/test",
    "https://user:password@checkout.paystack.com/test",
    "https://checkout.paystack.com:444/test",
    "/account",
    undefined,
  ])
    assert.throws(() => paystackCheckoutURL(url));
});

test("the provider client fails closed on malformed, redirected, denied, or uncertain responses", async () => {
  const restore = configure();
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (_input, options) => {
      assert.equal(options?.redirect, "error");
      assert.equal(options?.cache, "no-store");
      return Response.json({ status: true, data: { id: 1 } });
    };
    assert.deepEqual(await paystack("/transaction/verify/PANS-test-one"), {
      id: 1,
    });
    for (const response of [
      new Response("<html>unavailable</html>"),
      Response.json({ status: false, message: "secret provider diagnostic" }),
      Response.json({ status: true }),
      Response.json({ status: true, data: {} }, { status: 403 }),
    ]) {
      globalThis.fetch = async () => response;
      await assert.rejects(
        paystack("/transaction/verify/PANS-test-one"),
        (error: any) =>
          error.status === 502 &&
          !error.message.includes("secret provider diagnostic"),
      );
    }
    globalThis.fetch = async () => {
      throw new Error("private upstream details");
    };
    await assert.rejects(
      paystack("/refund", "POST", {}),
      (error: any) =>
        error.status === 502 && !error.message.includes("private upstream"),
    );
    delete process.env.PAYSTACK_SECRET_KEY;
    let called = false;
    globalThis.fetch = async () => {
      called = true;
      return Response.json({});
    };
    await assert.rejects(paystack("/refund", "POST", {}));
    assert.equal(called, false);
  } finally {
    globalThis.fetch = original;
    restore();
  }
});

test("request limits count raw bytes even with missing or dishonest content lengths", async () => {
  const request = (body: string, length?: string) =>
    new Request("http://localhost/test", {
      method: "POST",
      body,
      headers: length ? { "Content-Length": length } : undefined,
    });
  assert.equal((await readRequestBytes(request("é"), 2)).toString(), "é");
  await assert.rejects(
    readRequestBytes(request("éé"), 3),
    (error: any) => error.status === 413,
  );
  await assert.rejects(
    readRequestBytes(request("123456", "1"), 5),
    (error: any) => error.status === 413,
  );
  await assert.rejects(
    readRequestBytes(request("1", "999"), 5),
    (error: any) => error.status === 413,
  );
});

test("production Vercel cannot grant purchases using test credentials", () => {
  const before = process.env.VERCEL_ENV,
    mode = process.env.PAYSTACK_MODE;
  try {
    process.env.VERCEL_ENV = "production";
    process.env.PAYSTACK_MODE = "test";
    assert.match(paymentConfigurationError() || "", /Test transactions/);
  } finally {
    if (before === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = before;
    if (mode === undefined) delete process.env.PAYSTACK_MODE;
    else process.env.PAYSTACK_MODE = mode;
  }
});
test("course checkout requires a complete ordered video set", async () => {
  const { completeDesignOutline } = await import("../src/lib/design-ready");
  const all = Array.from({ length: 40 }, (_, i) => ({
    position: i + 1,
    videoFile: i + 41,
  }));
  assert(completeDesignOutline(all));
  assert(!completeDesignOutline(all.slice(1)));
  assert(
    !completeDesignOutline([
      ...all.slice(0, -1),
      { position: 40, videoFile: 41 },
    ]),
  );
  assert(
    !completeDesignOutline([
      ...all.slice(0, -1),
      { position: 40, videoFile: null },
    ]),
  );
});
