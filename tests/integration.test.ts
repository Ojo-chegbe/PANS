import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createHmac } from "node:crypto";
import {
  expireReservations,
  reconcilePendingRefunds,
} from "../src/services/order-maintenance";
import { shutdown } from "../scripts/shutdown";
import type { Payload } from "payload";
import {
  registerEvent,
  requestMentor,
  mentorshipStatus,
  enroll,
  completeLesson,
  submitContent,
} from "../src/services/actions";
import {
  checkout,
  confirmPayment,
  cancelOrder,
  issueRefund,
  reconcileRefund,
} from "../src/services/commerce";
import { isStaff, type Actor, type RecordData } from "../src/lib/domain";
import {
  recoverPassword,
  requestAccessEmail,
  verifyAccount,
} from "../src/services/account-access";
let payload: Payload,
  admin: any,
  student: any,
  other: any,
  contributor: any,
  mentor: any,
  event: any,
  course: any,
  lesson: any,
  file: any,
  resource: any;
let rootClient: any,
  testDatabase = "",
  originalDatabaseURL = "";
let originalResendKey: string | undefined, originalSMTPHost: string | undefined;
const isolatedVariables = [
  "S3_BUCKET",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
  "PAYSTACK_SECRET_KEY",
  "PAYSTACK_WEBHOOK_SECRET",
  "PAYSTACK_MODE",
  "PAYSTACK_LIVE_ENABLED",
  "NEXT_PUBLIC_SERVER_URL",
];
let originalIsolation: (string | undefined)[] = [];
const system = { system: true, skipAudit: true };
before(
  async () => {
    if (existsSync(".env.local")) process.loadEnvFile(".env.local");
    assert.ok(
      process.env.DATABASE_URL,
      "Integration tests require the documented local PostgreSQL setup.",
    );
    originalDatabaseURL = process.env.DATABASE_URL!;
    const localDatabaseURL =
      process.env.LOCAL_DATABASE_URL || originalDatabaseURL;
    assert.ok(
      ["localhost", "127.0.0.1"].includes(new URL(localDatabaseURL).hostname),
      "Isolated integration tests must use local PostgreSQL, never the Neon app database.",
    );
    originalResendKey = process.env.RESEND_API_KEY;
    originalSMTPHost = process.env.SMTP_HOST;
    delete process.env.RESEND_API_KEY;
    delete process.env.SMTP_HOST;
    originalIsolation = isolatedVariables.map((name) => process.env[name]);
    for (const name of isolatedVariables) delete process.env[name];
    process.env.PAYSTACK_MODE = "test";
    process.env.PAYSTACK_LIVE_ENABLED = "0";
    process.env.NEXT_PUBLIC_SERVER_URL = "http://localhost:3000";
    const { Client } = await import("pg");
    rootClient = new Client({ connectionString: localDatabaseURL });
    await rootClient.connect();
    testDatabase = "pans_test_" + Date.now();
    await rootClient.query("CREATE DATABASE " + testDatabase);
    const url = new URL(localDatabaseURL);
    url.pathname = "/" + testDatabase;
    process.env.DATABASE_URL = url.href;
    const { getPayload } = await import("payload");
    const config = (await import("../src/payload.config")).default;
    payload = await getPayload({ config });
    const user = async (name: string, roles: any) =>
      payload.create({
        collection: "users",
        data: {
          name,
          email: name + "@example.test",
          password: "A-test-password-that-is-long",
          roles,
          _verified: true,
        },
        overrideAccess: true,
        context: system,
      });
    admin = await user("admin", ["admin"]);
    student = await user("student", ["student"]);
    other = await user("other", ["student"]);
    contributor = await user("contributor", ["student", "contributor"]);
    mentor = await user("mentor", ["mentor"]);
    file = await payload.create({
      collection: "files",
      data: {
        label: "Test protected guide",
        visibility: "private",
        owner: admin.id,
      },
      file: {
        name: "protected-test.zip",
        mimetype: "application/zip",
        data: Buffer.from(
          "504b0506000000000000000000000000000000000000",
          "hex",
        ),
        size: 22,
      },
      overrideAccess: true,
      context: system,
    });
    course = await payload.create({
      collection: "courses",
      data: {
        title: "Test course",
        slug: "test-course",
        description: "A course used only in the isolated integration database.",
        isFree: true,
        reviewStatus: "approved",
        _status: "published",
      },
      overrideAccess: true,
      context: system,
    });
    lesson = await payload.create({
      collection: "lessons",
      data: {
        title: "Test lesson",
        slug: "test-lesson",
        description: "A private lesson.",
        course: course.id,
        position: 1,
        attachments: [{ file: file.id }],
        reviewStatus: "approved",
        _status: "published",
      },
      overrideAccess: true,
      context: system,
    });
    event = await payload.create({
      collection: "events",
      data: {
        title: "Test workshop",
        slug: "test-workshop",
        description: "A workshop with one available place.",
        capacity: 1,
        startsAt: new Date(Date.now() + 86400000).toISOString(),
        registrationDeadline: new Date(Date.now() + 3600000).toISOString(),
        eventStatus: "upcoming",
        reviewStatus: "approved",
        _status: "published",
      },
      overrideAccess: true,
      context: system,
    });
    resource = await payload.create({
      collection: "resources",
      data: {
        title: "Pending resource",
        slug: "pending-resource",
        description: "This draft must stay private.",
        resourceType: "Article",
        reviewStatus: "pending",
        _status: "draft",
        owner: contributor.id,
      },
      overrideAccess: true,
      context: system,
    });
  },
  { timeout: 180000 },
);
after(async () => {
  if (payload) await shutdown(payload);
  if (rootClient && testDatabase) {
    await rootClient.query("DROP DATABASE " + testDatabase);
    await rootClient.end();
  }
  process.env.DATABASE_URL = originalDatabaseURL;
  if (originalResendKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = originalResendKey;
  if (originalSMTPHost === undefined) delete process.env.SMTP_HOST;
  else process.env.SMTP_HOST = originalSMTPHost;
  isolatedVariables.forEach((name, i) => {
    if (originalIsolation[i] === undefined) delete process.env[name];
    else process.env[name] = originalIsolation[i];
  });
});
test("public users cannot read pending submissions or protected lessons", async () => {
  const drafts = await payload.find({
    collection: "resources",
    where: { id: { equals: resource.id } },
    overrideAccess: false,
  });
  assert.equal(drafts.totalDocs, 0);
  await assert.rejects(
    payload.findByID({
      collection: "lessons",
      id: lesson.id,
      overrideAccess: false,
    }),
  );
  await assert.rejects(
    payload.findByID({
      collection: "files",
      id: file.id,
      overrideAccess: false,
      user: student,
    }),
  );
});

test("verification resend rotates tokens, hides account existence and consumes a link once", async () => {
  const send = payload.sendEmail;
  const adapterSend = payload.email.sendEmail;
  const messages: any[] = [];
  payload.email.sendEmail = payload.sendEmail = async (message: any) => {
    messages.push(message);
    return {};
  };
  try {
    const user = await payload.create({
      collection: "users",
      data: {
        name: "Recover verification",
        email: "verify-recovery@example.test",
        password: "Original-password-for-recovery",
        roles: ["student"],
      },
      overrideAccess: true,
      context: system,
    });
    const token = (mail: any) =>
      decodeURIComponent(
        String(mail.html).match(/verify-email\?token=([^"<\s]+)/)![1],
      );
    const initial = token(messages.at(-1));
    const known = await requestAccessEmail(payload, "verification", {
      email: user.email,
    });
    const newest = token(messages.at(-1));
    assert.notEqual(initial, newest);
    const unknown = await requestAccessEmail(payload, "verification", {
      email: "no-account@example.test",
    });
    assert.deepEqual(unknown, known);
    await assert.rejects(
      requestAccessEmail(payload, "verification", { email: user.email }),
      (error: any) => error.status === 429,
    );
    await assert.rejects(
      verifyAccount(payload, initial),
      /invalid|already been used/,
    );
    const results = await Promise.allSettled([
      verifyAccount(payload, newest),
      verifyAccount(payload, newest),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(results.filter((r) => r.status === "rejected").length, 1);
    const verified = await payload.findByID({
      collection: "users",
      id: user.id,
      overrideAccess: true,
    });
    assert.equal(verified._verified, true);
    const before = messages.length;
    assert.deepEqual(
      await requestAccessEmail(payload, "verification", {
        email: student.email,
      }),
      known,
    );
    assert.equal(messages.length, before);
  } finally {
    payload.sendEmail = send;
    payload.email.sendEmail = adapterSend;
  }
});

test("password recovery rejects weak/reused links and revokes every existing session", async () => {
  const send = payload.sendEmail;
  const adapterSend = payload.email.sendEmail;
  const messages: any[] = [];
  payload.email.sendEmail = payload.sendEmail = async (message: any) => {
    messages.push(message);
    return {};
  };
  try {
    const email = "password-recovery@example.test";
    const password = "Original-recovery-password";
    await payload.create({
      collection: "users",
      data: {
        name: "Recovery member",
        email,
        password,
        roles: ["student"],
        _verified: true,
      },
      overrideAccess: true,
      context: system,
    });
    const a = await payload.login({
      collection: "users",
      data: { email, password },
    });
    const b = await payload.login({
      collection: "users",
      data: { email, password },
    });
    const authenticated = async (token: string | undefined) =>
      (
        await payload.auth({
          headers: new Headers({ authorization: `JWT ${token}` }),
        })
      ).user;
    assert.ok(await authenticated(a.token));
    assert.ok(await authenticated(b.token));
    const known = await requestAccessEmail(payload, "reset", { email });
    const unknown = await requestAccessEmail(payload, "reset", {
      email: "no-reset-account@example.test",
    });
    assert.deepEqual(known, unknown);
    const token = decodeURIComponent(
      String(messages.at(-1).html).match(
        /reset-password\?token=([^"<\s]+)/,
      )![1],
    );
    await assert.rejects(
      recoverPassword(payload, { token, password: "short" }),
    );
    const result = await recoverPassword(payload, {
      token,
      password: "A-new-long-password-for-recovery",
    });
    assert.equal(result.redirect, "/sign-in?reset=success");
    assert.equal(await authenticated(a.token), null);
    assert.equal(await authenticated(b.token), null);
    await assert.rejects(
      recoverPassword(payload, { token, password }),
      /expired|already been used/,
    );
    await assert.rejects(
      payload.login({ collection: "users", data: { email, password } }),
    );
    const fresh = await payload.login({
      collection: "users",
      data: { email, password: "A-new-long-password-for-recovery" },
    });
    assert.ok(await authenticated(fresh.token));
  } finally {
    payload.sendEmail = send;
    payload.email.sendEmail = adapterSend;
  }
});

test("expired reset links cannot change passwords and recovery cannot verify an account", async () => {
  const user = await payload.create({
    collection: "users",
    data: {
      name: "Unverified recovery",
      email: "unverified-recovery@example.test",
      password: "Original-password-that-is-long",
      roles: ["student"],
    },
    overrideAccess: true,
    context: system,
  });
  const token = await payload.forgotPassword({
    collection: "users",
    data: { email: user.email },
    disableEmail: true,
  });
  await payload.db.updateOne({
    collection: "users",
    id: user.id,
    data: {
      resetPasswordExpiration: new Date(Date.now() - 1000).toISOString(),
    },
    returning: false,
  });
  await assert.rejects(
    recoverPassword(payload, {
      token,
      password: "A-new-password-that-is-long",
    }),
    /expired/,
  );
  const newest = await payload.forgotPassword({
    collection: "users",
    data: { email: user.email },
    disableEmail: true,
  });
  await recoverPassword(payload, {
    token: newest,
    password: "A-new-password-that-is-long",
  });
  const after = await payload.findByID({
    collection: "users",
    id: user.id,
    overrideAccess: true,
  });
  assert.equal(after._verified, false);
  await assert.rejects(
    payload.login({
      collection: "users",
      data: { email: user.email, password: "A-new-password-that-is-long" },
    }),
  );
});
test("a student cannot change roles or another member profile", async () => {
  const updated = await payload.update({
    collection: "users",
    id: student.id,
    data: {
      name: student.name,
      phone: "00000000000",
      level: "300L",
      department: "Pharmacy",
      bio: "",
    },
    overrideAccess: false,
    user: student,
  });
  assert.equal(updated.level, "300L");
  assert.equal(isStaff(updated as Actor), false);
  await assert.rejects(
    payload.update({
      collection: "users",
      id: student.id,
      data: { roles: ["admin"] },
      overrideAccess: false,
      user: student,
    }),
  );
  await assert.rejects(
    payload.update({
      collection: "users",
      id: other.id,
      data: { name: "Changed" },
      overrideAccess: false,
      user: student,
    }),
  );
  const fresh = await payload.findByID({
    collection: "users",
    id: student.id,
    overrideAccess: true,
  });
  assert.equal(isStaff(fresh as Actor), false);
});
test("contributor submissions stay pending and cannot be published by their owner", async () => {
  await submitContent(payload, contributor, {
    kind: "resources",
    title: "Contributor resource",
    description: "A useful resource awaiting an editorial review.",
    category: "Academic",
    resourceType: "Article",
    url: "https://example.test/resource",
  });
  const docs = await payload.find({
    collection: "resources",
    where: { slug: { contains: "contributor-resource" } },
    overrideAccess: true,
  });
  assert.equal(docs.docs.length, 1);
  assert.equal(docs.docs[0].reviewStatus, "pending");
  assert.equal(
    String(
      typeof docs.docs[0].owner === "object"
        ? docs.docs[0].owner?.id
        : docs.docs[0].owner,
    ),
    String(contributor.id),
  );
  await assert.rejects(
    payload.update({
      collection: "resources",
      id: docs.docs[0].id,
      data: { _status: "published", reviewStatus: "approved" },
      overrideAccess: false,
      user: contributor,
    }),
  );
});
test("simultaneous registrations cannot overbook an event and repeated requests are idempotent", async () => {
  const input = {
    event: event.id,
    phone: "",
    level: "300L",
    department: "Pharmacy",
    membership: true,
  };
  const results = await Promise.allSettled([
    registerEvent(payload, student, input),
    registerEvent(payload, other, input),
  ]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  const rows = await payload.find({
    collection: "registrations",
    where: { event: { equals: event.id } },
    overrideAccess: true,
    depth: 0,
  });
  assert.equal(rows.totalDocs, 1);
  const winner =
    String(rows.docs[0].owner) === String(student.id) ? student : other;
  await registerEvent(payload, winner, input);
  assert.equal(
    (
      await payload.count({
        collection: "registrations",
        where: { event: { equals: event.id } },
        overrideAccess: true,
      })
    ).totalDocs,
    1,
  );
});
test("free enrolment grants lesson and file access only to the enrolled member", async () => {
  await enroll(payload, student, { course: course.id });
  await enroll(payload, student, { course: course.id });
  const accessible = await payload.findByID({
    collection: "lessons",
    id: lesson.id,
    overrideAccess: false,
    user: student,
  });
  assert.equal(accessible.id, lesson.id);
  const allowed = await payload.findByID({
    collection: "files",
    id: file.id,
    overrideAccess: false,
    user: student,
  });
  assert.equal(allowed.id, file.id);
  await assert.rejects(
    payload.findByID({
      collection: "files",
      id: file.id,
      overrideAccess: false,
      user: other,
    }),
  );
  assert.equal(
    (
      await payload.count({
        collection: "enrollments",
        where: { owner: { equals: student.id } },
        overrideAccess: true,
      })
    ).totalDocs,
    1,
  );
  await completeLesson(payload, student, { lesson: lesson.id });
  await completeLesson(payload, student, { lesson: lesson.id });
  assert.equal(
    (
      await payload.count({
        collection: "progress",
        where: { owner: { equals: student.id } },
        overrideAccess: true,
      })
    ).totalDocs,
    1,
  );
});
test("free checkout grants exactly one entitlement and does not expose private orders", async () => {
  const product = await payload.create({
    collection: "products",
    data: {
      title: "Free test guide",
      slug: "free-test-guide",
      description: "An actual protected test file.",
      type: "digital",
      file: file.id,
      price: 0,
      salesOpen: true,
      reviewStatus: "approved",
      _status: "published",
    },
    overrideAccess: true,
    context: system,
  });
  const result = await checkout(payload, other, {
    items: [{ product: product.id, quantity: 1 }],
  });
  assert.match(result.redirect, /^\/account\/orders\//);
  const orders = await payload.find({
    collection: "orders",
    where: { owner: { equals: other.id } },
    depth: 0,
    overrideAccess: true,
  });
  assert.equal(orders.docs[0].paymentStatus, "paid");
  await assert.rejects(
    payload.findByID({
      collection: "orders",
      id: orders.docs[0].id,
      overrideAccess: false,
      user: student,
    }),
  );
  assert.equal(
    (
      await payload.count({
        collection: "entitlements",
        where: {
          and: [
            { owner: { equals: other.id } },
            { product: { equals: product.id } },
          ],
        },
        overrideAccess: true,
      })
    ).totalDocs,
    1,
  );
});
test("mentorship status changes respect ownership and assignment", async () => {
  await requestMentor(payload, student, {
    phone: "",
    level: "300L",
    interest: "Research",
    careerGoal: "Clinical research",
    preferredType: "Pharmacist",
    message: "I would like guidance on starting a research project.",
  });
  const docs = await payload.find({
    collection: "mentorship-requests",
    where: { owner: { equals: student.id } },
    depth: 0,
    overrideAccess: true,
  });
  const request = docs.docs[0];
  await assert.rejects(
    mentorshipStatus(payload, other, { id: request.id, status: "accepted" }),
  );
  await payload.update({
    collection: "mentorship-requests",
    id: request.id,
    data: { assignedMentor: mentor.id, status: "assigned" },
    overrideAccess: true,
    context: system,
  });
  await mentorshipStatus(payload, mentor, {
    id: request.id,
    status: "accepted",
  });
  assert.equal(
    (
      await payload.findByID({
        collection: "mentorship-requests",
        id: request.id,
        overrideAccess: true,
      })
    ).status,
    "accepted",
  );
});

test("paid checkout, duplicate confirmation and verified full refunds preserve access rules", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.PAYSTACK_SECRET_KEY;
  process.env.PAYSTACK_SECRET_KEY = "sk_test_local_only";
  let reference = "";
  let amount = 250000;
  let paymentPatch: Record<string, unknown> = {};
  let refunds = 0;
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "api.paystack.co");
    let data: any;
    if (url.pathname === "/transaction/initialize") {
      const body = JSON.parse(String(options?.body));
      reference = body.reference;
      data = { authorization_url: "https://checkout.paystack.com/local-test" };
    } else if (
      url.pathname.startsWith("/transaction/verify/") ||
      url.pathname === "/transaction/7331"
    )
      data = {
        id: 7331,
        domain: "test",
        reference,
        amount,
        currency: "NGN",
        status: "success",
        customer: { email: student.email },
        ...paymentPatch,
      };
    else if (url.pathname === "/refund" && options?.method === "POST") {
      refunds++;
      const recorded = await payload.find({
        collection: "orders",
        where: { reference: { equals: reference } },
        limit: 1,
        overrideAccess: true,
      });
      assert.equal(
        recorded.docs[0].paymentStatus,
        "refund-pending",
        "Refund intent must commit before the external request",
      );
      throw new Error(
        "Simulated connection loss AFTER the provider accepted the refund",
      );
    } else if (url.pathname === "/refund") {
      data = [
        {
          id: 912,
          reference: "PANS-REFUND-" + reference,
          domain: "test",
          amount: 250000,
          currency: "NGN",
          status: "pending",
        },
      ];
    } else if (url.pathname === "/refund/912")
      data = {
        id: 912,
        domain: "test",
        transaction: 7331,
        amount: 250000,
        currency: "NGN",
        status: "processed",
      };
    else throw new Error("Unexpected payment request in isolated tests.");
    return Response.json({ status: true, data });
  };
  try {
    const paidFile = await payload.create({
      collection: "files",
      data: { label: "Paid test file", visibility: "private", owner: admin.id },
      file: {
        name: "paid-test.zip",
        mimetype: "application/zip",
        data: Buffer.from(
          "504b0506000000000000000000000000000000000000",
          "hex",
        ),
        size: 22,
      },
      overrideAccess: true,
      context: system,
    });
    const product = await payload.create({
      collection: "products",
      data: {
        title: "Paid test guide",
        slug: "paid-test-guide",
        description: "A protected file for payment verification tests.",
        type: "digital",
        file: paidFile.id,
        price: 250000,
        salesOpen: true,
        reviewStatus: "approved",
        _status: "published",
      },
      overrideAccess: true,
      context: system,
    });
    await assert.rejects(
      checkout(payload, student, {
        items: [{ product: product.id, quantity: 1 }],
        expectedTotal: 1,
      }),
    );
    await checkout(payload, student, {
      items: [{ product: product.id, quantity: 1 }],
    });
    for (const patch of [
      { domain: "live" },
      { currency: "USD" },
      { customer: { email: other.email } },
      { status: "pending" },
    ]) {
      paymentPatch = patch;
      await assert.rejects(confirmPayment(payload, reference, student));
    }
    paymentPatch = {};
    await assert.rejects(
      confirmPayment(payload, reference, other),
      (error: any) => error.status === 404,
    );
    const basket = await payload.create({
      collection: "carts",
      data: {
        key: String(student.id),
        owner: student.id,
        items: [{ product: product.id, quantity: 1 }],
      },
      overrideAccess: true,
      context: system,
    });
    amount = 1;
    await assert.rejects(confirmPayment(payload, reference, student));
    amount = 250000;
    const order = await confirmPayment(payload, reference, student);
    assert.equal(
      (
        await payload.findByID({
          collection: "carts",
          id: basket.id,
          overrideAccess: true,
        })
      ).items?.length,
      0,
    );
    await payload.update({
      collection: "carts",
      id: basket.id,
      data: { items: [{ product: product.id, quantity: 1 }] },
      overrideAccess: true,
      context: system,
    });
    await confirmPayment(payload, reference, student);
    assert.equal(
      (
        await payload.findByID({
          collection: "carts",
          id: basket.id,
          overrideAccess: true,
        })
      ).items?.length,
      1,
      "Rechecking a paid order must preserve newly added basket items",
    );
    await assert.rejects(
      payload.delete({
        collection: "orders",
        id: order.id,
        overrideAccess: false,
        user: admin,
      }),
    );
    const tampered = await payload.update({
      collection: "orders",
      id: order.id,
      data: { owner: other.id, total: 1, paymentStatus: "refunded" },
      overrideAccess: false,
      user: admin,
    });
    assert.equal(tampered.total, 250000);
    assert.equal(tampered.paymentStatus, "paid");
    assert.equal(
      typeof tampered.owner === "object" ? tampered.owner?.id : tampered.owner,
      student.id,
    );
    assert.equal(order.paymentStatus, "paid");
    assert.equal(
      (
        await payload.count({
          collection: "entitlements",
          where: {
            and: [
              { owner: { equals: student.id } },
              { product: { equals: product.id } },
            ],
          },
          overrideAccess: true,
        })
      ).totalDocs,
      1,
    );
    assert.equal(
      (
        await payload.findByID({
          collection: "files",
          id: paidFile.id,
          overrideAccess: false,
          user: student,
        })
      ).id,
      paidFile.id,
    );
    await assert.rejects(issueRefund(payload, student, order.id));
    await issueRefund(payload, admin, order.id);
    await issueRefund(payload, admin, order.id);
    assert.equal(refunds, 1);
    await reconcileRefund(payload, 912);
    await reconcileRefund(payload, 912);
    assert.equal(
      (
        await payload.findByID({
          collection: "orders",
          id: order.id,
          overrideAccess: true,
        })
      ).paymentStatus,
      "refunded",
    );
    await assert.rejects(
      payload.findByID({
        collection: "files",
        id: paidFile.id,
        overrideAccess: false,
        user: student,
      }),
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.PAYSTACK_SECRET_KEY;
    else process.env.PAYSTACK_SECRET_KEY = originalKey;
  }
});

test("reservation retries do not reserve stock twice and late payments cannot create negative stock", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.PAYSTACK_SECRET_KEY;
  process.env.PAYSTACK_SECRET_KEY = "sk_test_local_only";
  let reference = "",
    status = "pending";
  let initializations = 0;
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "api.paystack.co");
    if (url.pathname === "/transaction/initialize") {
      reference = JSON.parse(String(options?.body)).reference;
      initializations++;
      return Response.json({
        status: true,
        data: {
          authorization_url: "https://checkout.paystack.com/local-stock-test",
        },
      });
    }
    return Response.json({
      status: true,
      data: {
        id: 7441,
        domain: "test",
        reference,
        status,
        amount: 100000,
        currency: "NGN",
        customer: { email: other.email },
      },
    });
  };
  try {
    const product = await payload.create({
      collection: "products",
      data: {
        title: "Physical test item",
        slug: "physical-test-item",
        description: "An isolated inventory test item.",
        type: "physical",
        price: 100000,
        stock: 1,
        salesOpen: true,
        reviewStatus: "approved",
        _status: "published",
      },
      overrideAccess: true,
      context: system,
    });
    const input = { items: [{ product: product.id, quantity: 1 }] };
    const checkouts = await Promise.all([
      checkout(payload, other, input),
      checkout(payload, other, input),
      checkout(payload, other, input),
    ]);
    assert.equal(new Set(checkouts.map((result) => result.redirect)).size, 1);
    assert.equal(initializations, 1);
    await assert.rejects(checkout(payload, student, input));
    assert.equal(
      (
        await payload.findByID({
          collection: "products",
          id: product.id,
          overrideAccess: true,
        })
      ).stock,
      0,
    );
    const found = await payload.find({
      collection: "orders",
      where: { reference: { equals: reference } },
      limit: 1,
      overrideAccess: true,
    });
    const order = found.docs[0];
    await cancelOrder(payload, other, order.id, true);
    assert.equal(
      (
        await payload.findByID({
          collection: "products",
          id: product.id,
          overrideAccess: true,
        })
      ).stock,
      1,
    );
    await payload.update({
      collection: "products",
      id: product.id,
      data: { stock: 0 },
      overrideAccess: true,
      context: system,
    });
    status = "success";
    await confirmPayment(payload, reference, other);
    const paid = await payload.findByID({
      collection: "orders",
      id: order.id,
      overrideAccess: true,
    });
    assert.equal(paid.paymentStatus, "paid");
    assert.equal(paid.fulfilment, "needs-attention");
    assert.equal(
      (
        await payload.findByID({
          collection: "products",
          id: product.id,
          overrideAccess: true,
        })
      ).stock,
      0,
    );
    // A late payment that CAN be fulfilled must retain the allocation marker,
    // so a provider-confirmed refund returns that inventory exactly once.
    await payload.update({
      collection: "products",
      id: product.id,
      data: { stock: 2 },
      overrideAccess: true,
      context: system,
    });
    status = "pending";
    await checkout(payload, other, input);
    const second = await payload.find({
      collection: "orders",
      where: { reference: { equals: reference } },
      limit: 1,
      overrideAccess: true,
    });
    await cancelOrder(payload, other, second.docs[0].id, true);
    status = "success";
    const late = await confirmPayment(payload, reference, other);
    assert.equal(late.stockReserved, true);
    assert.equal(
      (
        await payload.findByID({
          collection: "products",
          id: product.id,
          overrideAccess: true,
        })
      ).stock,
      1,
    );
    const paymentFetch = globalThis.fetch;
    globalThis.fetch = async (input, options) => {
      if (new URL(String(input)).pathname === "/refund/9333")
        return Response.json({
          status: true,
          data: {
            id: 9333,
            domain: "test",
            amount: 100000,
            currency: "NGN",
            status: "processed",
            transaction: { id: 7441, domain: "test", reference },
          },
        });
      return paymentFetch(input, options);
    };
    await reconcileRefund(payload, 9333);
    await reconcileRefund(payload, 9333);
    assert.equal(
      (
        await payload.findByID({
          collection: "products",
          id: product.id,
          overrideAccess: true,
        })
      ).stock,
      2,
    );
    status = "pending";
    await checkout(payload, other, input);
    await reconcileRefund(payload, 9333);
    assert.equal(
      (await confirmPayment(payload, reference, other)).paymentStatus,
      "refunded",
      "An out-of-order charge event must not revive a provider-refunded order",
    );
    assert.equal(
      (
        await payload.findByID({
          collection: "products",
          id: product.id,
          overrideAccess: true,
        })
      ).stock,
      2,
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.PAYSTACK_SECRET_KEY;
    else process.env.PAYSTACK_SECRET_KEY = originalKey;
  }
});

test("checkout initialization failures retain one order and signed webhooks verify with the provider", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.PAYSTACK_SECRET_KEY;
  const originalSigning = process.env.PAYSTACK_WEBHOOK_SECRET;
  process.env.PAYSTACK_SECRET_KEY = "sk_test_isolated";
  process.env.PAYSTACK_WEBHOOK_SECRET = "whsec_isolated";
  let reference = "",
    calls = 0,
    amount = 100000,
    url = "https://attacker.example/checkout";
  const { POST: webhook } =
    await import("../src/app/(site)/api/paystack/webhook/route");
  globalThis.fetch = async (input, options) => {
    calls++;
    const endpoint = new URL(String(input));
    assert.equal(endpoint.hostname, "api.paystack.co");
    if (endpoint.pathname === "/transaction/initialize") {
      const body = JSON.parse(String(options?.body));
      if (reference) assert.equal(body.reference, reference);
      reference = body.reference;
      return Response.json({ status: true, data: { authorization_url: url } });
    }
    return Response.json({
      status: true,
      data: {
        id: 8881,
        domain: "test",
        reference,
        amount,
        currency: "NGN",
        status: "success",
        customer: { email: other.email },
      },
    });
  };
  const request = (raw: string, signed = true) => {
    const t = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha512", "whsec_isolated")
      .update(t + ".")
      .update(raw)
      .digest("hex");
    return new Request("http://localhost:3000/api/paystack/webhook", {
      method: "POST",
      body: raw,
      headers: signed
        ? { "Paystack-Signature": `t=${t},v1=whk_test:${signature}` }
        : undefined,
    });
  };
  try {
    const product = await payload.create({
      collection: "products",
      data: {
        title: "Webhook stock fixture",
        slug: "webhook-stock-fixture",
        description: "Isolated payment initialization and webhook fixture.",
        type: "physical",
        price: 100000,
        stock: 2,
        salesOpen: true,
        _status: "published",
        reviewStatus: "approved",
      },
      overrideAccess: true,
      context: system,
    });
    const input = { items: [{ product: product.id, quantity: 1 }] };
    await assert.rejects(checkout(payload, other, input));
    let orders = await payload.find({
      collection: "orders",
      where: { reference: { equals: reference } },
      overrideAccess: true,
    });
    const id = orders.docs[0].id;
    assert.equal(orders.docs[0].checkoutURL, null);
    assert.equal(orders.docs[0].paymentStatus, "pending");
    await assert.rejects(
      payload.update({
        collection: "orders",
        id,
        data: { fulfilment: "collected" },
        overrideAccess: false,
        user: admin,
      }),
    );
    url = "https://checkout.paystack.com/isolated-webhook";
    await checkout(payload, other, input);
    orders = await payload.find({
      collection: "orders",
      where: { reference: { equals: reference } },
      overrideAccess: true,
    });
    assert.equal(orders.totalDocs, 1);
    assert.equal(
      (
        await payload.findByID({
          collection: "products",
          id: product.id,
          overrideAccess: true,
        })
      ).stock,
      1,
    );
    const raw = JSON.stringify({
      event: "charge.success",
      data: { reference, amount: 1 },
    });
    const before = calls;
    assert.equal((await webhook(request(raw, false))).status, 401);
    assert.equal((await webhook(request(raw + " ", false))).status, 401);
    assert.equal(calls, before);
    assert.equal((await webhook(request("{"))).status, 400);
    assert.equal((await webhook(request("x".repeat(200001)))).status, 413);
    amount = 1;
    assert.equal((await webhook(request(raw))).status, 500);
    assert.equal(
      (
        await payload.findByID({
          collection: "orders",
          id,
          overrideAccess: true,
        })
      ).paymentStatus,
      "pending",
    );
    amount = 100000;
    assert.equal((await webhook(request(raw))).status, 200);
    assert.equal((await webhook(request(raw))).status, 200);
    assert.equal(
      (
        await payload.findByID({
          collection: "orders",
          id,
          overrideAccess: true,
        })
      ).paymentStatus,
      "paid",
    );
    assert.equal(
      (
        await payload.findByID({
          collection: "products",
          id: product.id,
          overrideAccess: true,
        })
      ).stock,
      1,
    );
    assert.equal(
      (
        await payload.count({
          collection: "notifications",
          where: {
            and: [
              { owner: { equals: other.id } },
              { url: { equals: "/account/orders/" + id } },
            ],
          },
          overrideAccess: true,
        })
      ).totalDocs,
      1,
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.PAYSTACK_SECRET_KEY;
    else process.env.PAYSTACK_SECRET_KEY = originalKey;
    if (originalSigning === undefined)
      delete process.env.PAYSTACK_WEBHOOK_SECRET;
    else process.env.PAYSTACK_WEBHOOK_SECRET = originalSigning;
  }
});

test("payment maintenance processes beyond the first batch and leaves other environments untouched", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.PAYSTACK_SECRET_KEY;
  process.env.PAYSTACK_SECRET_KEY = "sk_test_isolated";
  const fixtures: any[] = [];
  let verified = 0,
    reconciled = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "api.paystack.co");
    if (url.pathname.startsWith("/transaction/verify/")) {
      verified++;
      return Response.json({
        status: true,
        data: {
          id: 9900 + verified,
          reference: url.pathname.split("/").pop(),
          domain: "test",
          currency: "NGN",
          amount: 10000,
          status: "abandoned",
          customer: { email: other.email },
        },
      });
    }
    assert.equal(url.pathname, "/refund");
    reconciled++;
    return Response.json({
      status: true,
      data: [
        {
          id: 19000 + reconciled,
          reference: url.searchParams.get("reference"),
          domain: "test",
          amount: 10000,
          currency: "NGN",
          status: "pending",
        },
      ],
    });
  };
  try {
    for (const status of ["pending", "refund-pending"] as const) {
      for (let index = 0; index < 26; index++) {
        fixtures.push(
          await payload.create({
            collection: "orders",
            data: {
              owner: other.id,
              reference: `PANS-test-maintenance-${status}-${index}`,
              customerEmail: other.email,
              total: 10000,
              currency: "NGN",
              paymentStatus: status,
              reservationExpiresAt: new Date(Date.now() - 60000).toISOString(),
              stockReserved: false,
            },
            overrideAccess: true,
            context: system,
          }),
        );
      }
    }
    const live = await payload.create({
      collection: "orders",
      data: {
        owner: other.id,
        reference: "PANS-live-maintenance-untouched",
        customerEmail: other.email,
        total: 10000,
        currency: "NGN",
        paymentStatus: "pending",
        reservationExpiresAt: new Date(Date.now() - 60000).toISOString(),
        stockReserved: false,
      },
      overrideAccess: true,
      context: system,
    });
    await expireReservations(payload);
    await reconcilePendingRefunds(payload);
    assert.equal(verified, 26);
    assert.equal(reconciled, 26);
    for (const fixture of fixtures.filter(
      (order) => order.paymentStatus === "pending",
    ))
      assert.equal(
        (
          await payload.findByID({
            collection: "orders",
            id: fixture.id,
            overrideAccess: true,
          })
        ).paymentStatus,
        "cancelled",
      );
    assert.equal(
      (
        await payload.findByID({
          collection: "orders",
          id: live.id,
          overrideAccess: true,
        })
      ).paymentStatus,
      "pending",
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.PAYSTACK_SECRET_KEY;
    else process.env.PAYSTACK_SECRET_KEY = originalKey;
  }
});

test("contributors can revise requested changes without gaining publication rights", async () => {
  await payload.update({
    collection: "resources",
    id: resource.id,
    data: {
      reviewStatus: "changes-requested",
      reviewNotes: "Please expand the source information.",
    },
    overrideAccess: true,
    context: system,
  });
  await submitContent(payload, contributor, {
    id: resource.id,
    kind: "resources",
    title: "Revised resource",
    description: "An expanded resource with clearer source information.",
    category: "Academic",
    resourceType: "Article",
    url: "https://example.test/revised",
  });
  const revised = await payload.findByID({
    collection: "resources",
    id: resource.id,
    draft: true,
    overrideAccess: true,
  });
  assert.equal(revised.reviewStatus, "pending");
  assert.equal(revised._status, "draft");
  assert.equal(revised.title, "Revised resource");
  await assert.rejects(
    submitContent(payload, other, {
      id: resource.id,
      kind: "resources",
      title: "Not my resource",
      description: "This change must never be accepted by the platform.",
      category: "Academic",
      resourceType: "Article",
    }),
  );
});

test(
  "browser purchase flow confirms automatically and recovers safely from pending or failed checks",
  { skip: process.env.PANS_PAYMENT_BROWSER !== "1", timeout: 240000 },
  async () => {
    assert.ok(
      existsSync(".next/BUILD_ID"),
      "Build the production app before running payment browser checks.",
    );
    const { spawn } = await import("node:child_process");
    const { createServer } = await import("node:net");
    const { mkdirSync, createWriteStream } = await import("node:fs");
    const { chromium } = await import("@playwright/test");
    const probe = createServer();
    // Bind a fresh port. Browser interception below preserves the compiled
    // canonical origin without contacting any preview already using that port.
    await new Promise<void>((resolve, reject) => {
      probe.once("error", reject);
      probe.listen(0, "127.0.0.1", resolve);
    });
    const port = (probe.address() as { port: number }).port;
    await new Promise<void>((resolve, reject) =>
      probe.close((error) => (error ? reject(error) : resolve())),
    );
    const origin = "http://localhost:3000";
    const isolatedOrigin = "http://localhost:" + port;
    mkdirSync(".data/qa", { recursive: true });
    const log = createWriteStream(".data/payment-browser-server.log");
    const server = spawn(
      process.execPath,
      [
        "node_modules/next/dist/bin/next",
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ],
      {
        env: {
          ...process.env,
          NODE_ENV: "production",
          PANS_LOCAL_PREVIEW: "1",
          NEXT_PUBLIC_SERVER_URL: origin,
          PAYSTACK_MODE: "test",
          PAYSTACK_LIVE_ENABLED: "0",
          PAYSTACK_SECRET_KEY: "sk_test_browser_fixture",
          PAYSTACK_WEBHOOK_SECRET: "",
          S3_BUCKET: "",
          S3_ACCESS_KEY_ID: "",
          S3_SECRET_ACCESS_KEY: "",
          RESEND_API_KEY: "",
          SMTP_HOST: "",
          SMTP_USER: "",
          SMTP_PASSWORD: "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    server.stdout?.pipe(log);
    server.stderr?.pipe(log);
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      const deadline = Date.now() + 90000;
      while (true) {
        assert.equal(
          server.exitCode,
          null,
          "Isolated browser server exited; inspect .data/payment-browser-server.log",
        );
        try {
          if ((await fetch(isolatedOrigin + "/sign-in")).ok) break;
        } catch {}
        assert.ok(
          Date.now() < deadline,
          "Isolated browser server did not become ready.",
        );
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const product = await payload.create({
        collection: "products",
        data: {
          title: "Browser purchase fixture",
          slug: "browser-purchase-fixture",
          description: "An isolated product for payment browser checks.",
          type: "physical",
          price: 150000,
          stock: 3,
          salesOpen: true,
          _status: "published",
          reviewStatus: "approved",
        },
        overrideAccess: true,
        context: system,
      });
      const order = await payload.create({
        collection: "orders",
        data: {
          owner: other.id,
          reference: "PANS-test-browser-fixture",
          customerEmail: other.email,
          total: 150000,
          currency: "NGN",
          paymentStatus: "paid",
          fulfilment: "pending",
          items: [
            {
              product: product.id,
              title: product.title,
              unitPrice: 150000,
              quantity: 1,
              type: "physical",
            },
          ],
        },
        overrideAccess: true,
        context: system,
      });
      browser = await chromium.launch({ channel: "msedge", headless: true });
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
        serviceWorkers: "block",
      });
      await context.route(origin + "/**", async (route) => {
        const target = new URL(route.request().url());
        target.port = String(port);
        const response = await route.fetch({
          url: target.href,
          // Preserve the browser's canonical site and cookie when proxying to the isolated port.
          headers: { ...(await route.request().allHeaders()), origin },
          maxRedirects: 0,
        });
        await route.fulfill({ response });
      });
      const login = await context.request.post(
        isolatedOrigin + "/api/users/login",
        {
          headers: { Origin: origin },
          data: {
            email: other.email,
            password: "A-test-password-that-is-long",
          },
        },
      );
      assert.ok(login.ok());
      assert(
        (await context.cookies(origin)).some((c) => c.name === "payload-token"),
        "Missing test login session",
      );
      const page = await context.newPage();
      const { expect } = await import("@playwright/test");
      let submittedTotal: number | undefined;
      await page.route("**/api/hub/checkout", async (route) => {
        submittedTotal = route.request().postDataJSON().expectedTotal;
        await route.fulfill({
          status: 409,
          json: {
            message:
              "A product price has changed. Refresh your basket and review the total before paying.",
          },
        });
      });
      await page.goto(origin + "/store/" + product.slug);
      await page.getByRole("button", { name: "Buy now", exact: true }).click();
      await expect(page).toHaveURL(/\/checkout$/);
      await expect(
        page.getByText("Test checkout:", { exact: false }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Continue to secure payment" })
        .click();
      await expect(page.locator("main").getByRole("alert")).toContainText(
        "price has changed",
      );
      assert.equal(submittedTotal, 150000);
      const cart = await payload.find({
        collection: "carts",
        where: { owner: { equals: other.id } },
        limit: 1,
        overrideAccess: true,
      });
      assert.equal(
        cart.docs[0].items?.[0]?.quantity,
        1,
        "The basket must persist before starting payment",
      );
      let checks = 0;
      await page.route("**/api/hub/verify-payment", async (route) => {
        checks++;
        await route.fulfill(
          checks === 1
            ? {
                status: 409,
                json: { message: "Payment is processing.", retryable: true },
              }
            : {
                status: 200,
                json: { redirect: "/account/orders/" + order.id },
              },
        );
      });
      await page.goto(origin + "/payment/return?reference=" + order.reference);
      await expect(
        page.getByRole("heading", { name: "Your order is confirmed." }),
      ).toBeVisible({ timeout: 30000 });
      assert.equal(checks, 2);
      await page.reload();
      await page.getByRole("button", { name: /^Basket/ }).click();
      await expect(
        page.getByRole("dialog", { name: "Your basket" }),
      ).toContainText(product.title);
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await page.unroute("**/api/hub/verify-payment");
      checks = 0;
      await page.route("**/api/hub/verify-payment", async (route) => {
        checks++;
        await route.fulfill({
          status: 409,
          json: {
            message:
              "Paystack has not confirmed this payment. If you were debited, check your order before paying again.",
            retryable: false,
          },
        });
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(origin + "/payment/return?reference=" + order.reference);
      await expect(
        page.getByRole("button", { name: "Check payment again" }),
      ).toBeEnabled();
      assert.equal(checks, 1);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      );
      await page.screenshot({
        path: ".data/qa/payment-return-mobile.png",
        fullPage: true,
      });
      await page.getByRole("button", { name: "Check payment again" }).click();
      await expect.poll(() => checks).toBe(2);
      await page.unroute("**/api/hub/verify-payment");
      await page.route("**/api/hub/verify-payment", (route) =>
        route.abort("failed"),
      );
      await page.reload();
      await expect(
        page.getByText("We could not reach the payment service.", {
          exact: false,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Check payment again" }),
      ).toBeEnabled();
      await page.goto(origin + "/payment/return?reference=invalid");
      await expect(
        page.getByText("No payment reference was provided."),
      ).toBeVisible();
      await context.close();
    } finally {
      await browser?.close();
      if (server.exitCode === null) {
        const exited = new Promise<void>((resolve) =>
          server.once("exit", () => resolve()),
        );
        server.kill();
        await exited;
      }
      log.end();
    }
  },
);

test(
  "learning accounts retain verified attempts and isolate preview data",
  { timeout: 120000 },
  async () => {
    const { saveLearning, readState } =
      await import("../src/services/learning");
    const { learningReport, history } =
      await import("../src/services/learning-report");
    const { checks } = await import("../src/lib/web-design-checks");
    const opts = { overrideAccess: true, context: system, depth: 0 };
    const design = await payload.create({
      ...opts,
      collection: "courses",
      data: {
        title: "Design",
        slug: "web-design",
        description: "Temporary course",
        isFree: true,
        reviewStatus: "approved",
        _status: "published",
      },
    });
    const entry = await payload.create({
      ...opts,
      collection: "lessons",
      data: {
        title: "Week one",
        description: "Temporary",
        slug: "test-design",
        course: design.id,
        module: "Week 1 · Understand websites",
        position: 3,
        reviewStatus: "approved",
        _status: "published",
      },
    });
    const base = { viewer: student.id, preview: false, lesson: entry.id };
    const answers = checks[0].map((q) => q[4]);
    const quiz = { type: "quiz", token: crypto.randomUUID(), answers };
    const post = (change: unknown) =>
      saveLearning(payload, student, { ...base, change });
    await assert.rejects(post(quiz));
    await payload.create({
      ...opts,
      collection: "entitlements",
      data: {
        course: design.id,
        owner: student.id,
        key: "enrol:" + student.id,
        active: true,
      },
    });
    await payload.create({
      ...opts,
      collection: "entitlements",
      data: {
        course: design.id,
        owner: other.id,
        key: "other:" + other.id,
        active: true,
      },
    });
    await assert.rejects(post({ ...quiz, score: 10 }));
    await assert.rejects(post({ ...quiz, answers: answers.slice(1) }));
    await assert.rejects(
      saveLearning(payload, student, {
        ...base,
        viewer: other.id,
        change: quiz,
      }),
    );
    await assert.rejects(
      saveLearning(payload, student, { ...base, preview: true, change: quiz }),
    );
    await assert.rejects(learningReport(payload, student, false));
    await assert.rejects(history(payload, student, other.id, false, 1));
    await Promise.all([post(quiz), post(quiz)]);
    await post({
      ...quiz,
      token: crypto.randomUUID(),
      answers: answers.map((a) => (a + 1) % 3),
    });
    await post({ type: "task", index: 0, value: true });
    await post({ type: "video", seconds: 81 });
    await completeLesson(payload, student, { lesson: entry.id });
    const snap = await readState(payload, design.id, student.id, false);
    assert.equal(snap.scores[1], 10);
    assert.equal(snap.latest[1], 0);
    assert.equal(snap.counts[1], 2);
    assert.equal(snap.tasks["1-0"], true);
    assert.equal(snap.positions[entry.id], 81);
    const attempts = await history(payload, admin, student.id, false, 1);
    assert.equal(attempts.docs.length, 2);
    const report = await learningReport(payload, admin, false);
    assert.equal(report.length, 2);
    assert.equal(report.find((r) => r.id === student.id)?.completed, 1);
    assert.deepEqual(report.find((r) => r.id === other.id)?.best, {});
    assert.equal(
      (
        await payload.find({
          collection: "assessment-attempts",
          overrideAccess: false,
          user: other,
        })
      ).totalDocs,
      0,
    );
    assert.equal(
      (
        await payload.find({
          collection: "learning-state",
          overrideAccess: false,
          user: other,
        })
      ).totalDocs,
      0,
    );
    await saveLearning(payload, admin, {
      ...base,
      viewer: admin.id,
      preview: true,
      change: quiz,
    });
    assert.equal((await learningReport(payload, admin, true)).length, 1);
    assert.equal((await learningReport(payload, admin, false)).length, 2);
  },
);

test(
  "Paystack course purchase grants access exactly once after verification",
  { timeout: 60000 },
  async () => {
    const original = globalThis.fetch,
      key = process.env.PAYSTACK_SECRET_KEY;
    const opts = { overrideAccess: true, context: system, depth: 0 };
    const product = await payload.create({
      ...opts,
      collection: "products",
      data: {
        title: "Course checkout",
        slug: "isolated-course-payment",
        description: "Isolated course payment test.",
        type: "course",
        course: course.id,
        price: 250000,
        salesOpen: true,
        _status: "published",
        reviewStatus: "approved",
      },
    });
    let reference = "",
      status = "failed",
      amount = 250000;
    const grants = async () =>
      (
        await payload.count({
          ...opts,
          collection: "entitlements",
          where: {
            and: [
              { owner: { equals: other.id } },
              { product: { equals: product.id } },
              { active: { equals: true } },
            ],
          },
        })
      ).totalDocs;
    try {
      process.env.PAYSTACK_SECRET_KEY = "sk_test_isolated";
      globalThis.fetch = async (input, options) => {
        const url = new URL(String(input));
        assert.equal(url.hostname, "api.paystack.co");
        if (url.pathname === "/transaction/initialize") {
          const body = JSON.parse(String(options?.body));
          assert.equal(body.amount, 250000);
          assert.equal(body.currency, "NGN");
          assert.equal(body.email, other.email);
          assert.equal(
            body.callback_url,
            "http://localhost:3000/payment/return",
          );
          reference = body.reference;
          return Response.json({
            status: true,
            data: {
              authorization_url: "https://checkout.paystack.com/course-test",
            },
          });
        }
        assert.equal(url.pathname, "/transaction/verify/" + reference);
        return Response.json({
          status: true,
          data: {
            id: 8172871,
            domain: "test",
            reference,
            amount,
            currency: "NGN",
            status,
            customer: { email: other.email },
          },
        });
      };
      const result = await checkout(payload, other, {
        items: [{ product: product.id, quantity: 1 }],
        expectedTotal: 250000,
      });
      assert.equal(
        result.redirect,
        "https://checkout.paystack.com/course-test",
      );
      await assert.rejects(confirmPayment(payload, reference, other));
      status = "success";
      amount = 100;
      await assert.rejects(confirmPayment(payload, reference, other));
      assert.equal(await grants(), 0);
      amount = 250000;
      await assert.rejects(confirmPayment(payload, reference, student));
      assert.equal(
        (await confirmPayment(payload, reference, other)).paymentStatus,
        "paid",
      );
      await confirmPayment(payload, reference);
      assert.equal(await grants(), 1);
      assert.equal(
        (
          await payload.count({
            ...opts,
            collection: "enrollments",
            where: {
              and: [
                { owner: { equals: other.id } },
                { course: { equals: course.id } },
              ],
            },
          })
        ).totalDocs,
        1,
      );
    } finally {
      globalThis.fetch = original;
      if (key === undefined) delete process.env.PAYSTACK_SECRET_KEY;
      else process.env.PAYSTACK_SECRET_KEY = key;
    }
  },
);
