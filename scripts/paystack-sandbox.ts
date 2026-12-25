import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { parseEnv } from "node:util";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Client } from "pg";
import type { Payload } from "payload";
import { shutdown } from "./shutdown";
import { checkout, confirmPayment } from "../src/services/commerce";
import { paystackCheckoutURL } from "../src/lib/payment-config";
import { PaymentStatusError } from "../src/lib/domain";
import { PaystackError } from "../src/lib/paystack";

const mock = process.argv.includes("--rehearse");
let stage = "SETUP";
async function run() {
  const key = mock ? "sk_test_rehearsal" : readFileSync(0, "utf8").trim();
  assert(/^(sk|rk)_test_[!-~]+$/.test(key), "Only a test key is accepted");
  const local = new URL(
    parseEnv(readFileSync(".env.local", "utf8")).LOCAL_DATABASE_URL ?? "",
  );
  assert(
    ["localhost", "127.0.0.1"].includes(local.hostname) &&
      !local.searchParams.has("host"),
  );
  const name = "pans_sandbox_" + randomUUID().replaceAll("-", "");
  const root = new Client({ connectionString: local.href });
  local.pathname = "/" + name;
  let db: Payload | undefined,
    created = false,
    reference = "",
    destination = "",
    verified = false;
  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    const path = new URL(req.url || "/", "http://localhost");
    if (req.method === "GET" && path.pathname === "/start" && destination) {
      res.writeHead(303, { Location: destination });
      res.end();
      return;
    }
    if (
      path.pathname !== "/payment/return" ||
      !reference ||
      path.searchParams.get("reference") !== reference
    ) {
      res.writeHead(404);
      res.end();
      return;
    }
    if (!verified) res.setHeader("Refresh", "3");
    res.end(
      '<meta name="viewport" content="width=device-width"><title>PANS test checkout</title><main style="font:18px system-ui;max-width:560px;margin:12vh auto;padding:24px"><b>PANS / TEST MODE</b><h1>' +
        (verified ? "Payment verified" : "Checking with Paystack…") +
        "</h1><p>" +
        (verified
          ? "One test enrolment confirmed. You can close this tab."
          : "Keep this page open while PANS checks the payment.") +
        "</p>No real money was collected. Your live account is unchanged.</main>",
    );
  });
  const originalFetch = globalThis.fetch;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert(address && typeof address !== "string");
    const origin = "http://127.0.0.1:" + address.port;
    Object.assign(process.env, {
      DATABASE_URL: local.href,
      PAYLOAD_SECRET: randomUUID() + randomUUID(),
      PAYSTACK_SECRET_KEY: key,
      PAYSTACK_MODE: "test",
      PAYSTACK_LIVE_ENABLED: "0",
      PANS_LOCAL_PREVIEW: "1",
      NEXT_PUBLIC_SERVER_URL: origin,
      NODE_ENV: "development",
      S3_BUCKET: "",
      RESEND_API_KEY: "",
      SMTP_HOST: "",
      PAYSTACK_WEBHOOK_SECRET: "",
    });
    await root.connect();
    await root.query("CREATE DATABASE " + name);
    created = true;
    const { getPayload } = await import("payload");
    db = await getPayload({
      config: (await import("../src/payload.config")).default,
      disableOnInit: true,
    });
    const opts = {
      overrideAccess: true,
      context: { system: true, skipAudit: true },
      depth: 0,
    };
    const student = await db.create({
      ...opts,
      collection: "users",
      data: {
        email: "pans-test-" + randomUUID().slice(0, 8) + "@example.com",
        password: randomUUID(),
        name: "Test student",
        roles: ["student"],
        _verified: true,
      },
    });
    const published = {
      description: "Private payment rehearsal only.",
      reviewStatus: "approved" as const,
      _status: "published" as const,
    };
    const course = await db.create({
      ...opts,
      collection: "courses",
      data: {
        ...published,
        title: "Web Design test",
        slug: "sandbox-design",
        isFree: false,
      },
    });
    await db.create({
      ...opts,
      collection: "lessons",
      data: {
        ...published,
        title: "Test lesson",
        slug: "sandbox-lesson",
        position: 1,
        course: course.id,
      },
    });
    const product = await db.create({
      ...opts,
      collection: "products",
      data: {
        ...published,
        title: "Web Design test",
        slug: "sandbox-design",
        course: course.id,
        type: "course",
        price: 250000,
        salesOpen: true,
      },
    });
    let checks = 0;
    if (mock)
      globalThis.fetch = async (input, options) => {
        const url = new URL(String(input));
        if (url.origin === origin) return originalFetch(input, options);
        assert.equal(url.hostname, "api.paystack.co");
        if (url.pathname === "/transaction/initialize") {
          const body = JSON.parse(String(options?.body));
          assert.equal(body.callback_url, origin + "/payment/return");
          assert.equal(body.amount, 250000);
          return Response.json({
            status: true,
            data: {
              authorization_url: "https://checkout.paystack.com/rehearsal",
            },
          });
        }
        assert.equal(url.pathname, "/transaction/verify/" + reference);
        return Response.json({
          status: true,
          data: {
            id: 65323,
            reference,
            status: ++checks === 1 ? "abandoned" : "success",
            amount: 250000,
            currency: "NGN",
            domain: "test",
            customer: { email: student.email },
          },
        });
      };
    stage = "INITIALIZE";
    const order = await checkout(db, student, {
      items: [{ product: product.id, quantity: 1 }],
      expectedTotal: 250000,
    });
    destination = paystackCheckoutURL(order.redirect);
    const pending = (
      await db.find({
        ...opts,
        collection: "orders",
        where: { owner: { equals: student.id } },
      })
    ).docs[0];
    assert(
      pending.paymentStatus === "pending" &&
        pending.reference.startsWith("PANS-test-"),
    );
    reference = pending.reference;
    const grants = () =>
      db!.count({
        ...opts,
        collection: "entitlements",
        where: {
          and: [
            { owner: { equals: student.id } },
            { course: { equals: course.id } },
            { active: { equals: true } },
          ],
        },
      });
    assert.equal((await grants()).totalDocs, 0);
    if (mock) {
      assert.equal(
        (await fetch(origin + "/start", { redirect: "manual" })).status,
        303,
      );
    } else console.log("OPEN " + origin + "/start");
    const wait = (ms: number) =>
      new Promise((resolve) => setTimeout(resolve, ms));
    stage = "VERIFY";
    const end = Date.now() + 15 * 60 * 1000;
    while (Date.now() < end) {
      if (!mock) await wait(7000);
      try {
        assert.equal(
          (await confirmPayment(db, reference, student)).paymentStatus,
          "paid",
        );
        break;
      } catch (e) {
        if (
          (mock && checks > 1) ||
          !(e instanceof PaymentStatusError) ||
          (!e.retryable && e.paymentStatus !== "abandoned")
        )
          throw e;
      }
    }
    assert.equal((await grants()).totalDocs, 1);
    await confirmPayment(db, reference, student);
    assert.equal((await grants()).totalDocs, 1);
    assert.equal(
      (
        await db.count({
          ...opts,
          collection: "enrollments",
          where: { owner: { equals: student.id } },
        })
      ).totalDocs,
      1,
    );
    if (mock) assert.equal(checks, 2);
    verified = true;
    if (mock) {
      assert(
        (
          await (
            await fetch(origin + "/payment/return?reference=" + reference)
          ).text()
        ).includes("Payment verified"),
      );
    }
    console.log(
      mock
        ? "REHEARSAL PASSED"
        : "VERIFIED - Paystack test payment confirmed. One temporary enrolment.",
    );
    if (!mock) await wait(20000);
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
    delete process.env.PAYSTACK_SECRET_KEY;
    try {
      if (db) await shutdown(db);
    } finally {
      try {
        if (created) {
          await root.query("DROP DATABASE " + name);
          console.log("CLEANED - Temporary database removed.");
        }
      } finally {
        await root.end();
      }
    }
  }
}
run().catch((e) => {
  const code =
    e instanceof PaystackError
      ? "HTTP_" + Number(e.providerStatus)
      : e instanceof PaymentStatusError
        ? "PAYMENT_INCOMPLETE"
        : e.name === "DomainError"
          ? "PROVIDER_CHECK"
          : "LOCAL_ERROR";
  console.log("STOPPED " + stage + "_" + code);
  if (mock) console.error(e.stack?.split("\n").slice(0, 4).join("\n"));
  process.exitCode = 1;
});
