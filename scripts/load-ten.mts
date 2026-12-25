import { Client } from "pg";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { weeks } from "../src/lib/web-design";
import { createServer } from "node:net";
import { shutdown } from "../scripts/shutdown";
import assert from "node:assert/strict";
import { checks } from "../src/lib/web-design-checks";
// Run with the project Node executable and tsx after a production build.
// Uses a fresh loopback-only PostgreSQL database and port 3148.
// The Origin must match the value compiled into the localhost preview.
process.loadEnvFile(".env.local");
const base = "http://127.0.0.1:3148";
const probe = createServer();
await new Promise((ok, fail) =>
  probe.once("error", fail).listen(3148, "127.0.0.1", () => probe.close(ok)),
);
const students = Array.from({ length: 10 }, (_, i) => ({
  id: i + 2,
  name: "learner" + i,
  index: i,
  cookie: "",
  token: randomUUID(),
}));
const url = new URL(process.env.LOCAL_DATABASE_URL!);
assert(["postgres:", "postgresql:"].includes(url.protocol));
assert.equal(url.hostname, "127.0.0.1");
assert(!url.searchParams.has("host"));
const parent = new Client({ connectionString: url.href });
await parent.connect();
const name = "pans_load10_" + Date.now();
assert(/^pans_load10_[0-9]+$/.test(name));
await parent.query("CREATE DATABASE " + name);
url.pathname = "/" + name;
const password = randomUUID();
for (const key of Object.keys(process.env))
  if (/^(S3|RESEND|SMTP|PAYSTACK|DATABASE_URL|LOCAL_DATABASE|STRIPE)/.test(key))
    process.env[key] = "";
Object.assign(process.env, {
  DATABASE_URL: url.href,
  NEXT_PUBLIC_SERVER_URL: base,
  PANS_TEST_POOL_SIZE: "5",
  PANS_LOCAL_PREVIEW: "1",
  PAYLOAD_SECRET: randomUUID() + randomUUID(),
});
let db, server;
try {
  const { getPayload } = await import("payload");
  db = await getPayload({
    config: (await import("../src/payload.config")).default,
    disableOnInit: true,
  });
  const opts = {
    overrideAccess: true,
    depth: 0,
    context: { system: true, skipAudit: true },
  };
  for (const who of ["admin", ...students.map((s) => s.name)]) {
    await db.create({
      ...opts,
      collection: "users",
      data: {
        name: who,
        email: who + "@example.test",
        password,
        roles: [who === "admin" ? "admin" : "student"],
        _verified: true,
      },
    });
  }
  await db.create({
    ...opts,
    collection: "courses",
    data: {
      title: "Web Design",
      slug: "web-design",
      description: "Test design",
      isFree: true,
      reviewStatus: "approved",
      _status: "published",
    },
  });
  let i = 0;
  for (const [w, week] of weeks.entries())
    for (let j = 1; j <= week.count; j++) {
      i++;
      await db.create({
        ...opts,
        collection: "lessons",
        data: {
          title: w + 1 + "." + j + " · Lesson " + i,
          slug: "web-design-1-" + i,
          description: "Lesson",
          position: i,
          module: "Week " + (w + 1) + " · " + week.name,
          course: 1,
          reviewStatus: "approved",
          _status: "published",
        },
      });
    }
  for (const { id: owner } of students) {
    await db.create({
      ...opts,
      collection: "entitlements",
      data: { owner, course: 1, active: true, key: "access:" + owner },
    });
    await db.create({
      ...opts,
      collection: "enrollments",
      data: { owner, course: 1, key: "enrolled:" + owner },
    });
  }
  assert.equal(i, 40);
  assert.equal(db.db.pool.options.max, 5);
  const { rateLimit } = await import("../src/lib/security");
  const key = "complete-lesson:test-" + randomUUID();
  const limits = await Promise.allSettled(
    students.map(() => rateLimit(db, key, 3, 1440)),
  );
  assert.equal(limits.filter((r) => r.status === "fulfilled").length, 3);
  assert.equal(
    limits.filter((r) => r.status === "rejected" && r.reason.status === 429)
      .length,
    7,
  );
  console.log("QA pool 5, atomic rate limit passed 3 accepted 7 denied");
  await shutdown(db);
  db = null;
  console.log("QA isolated accounts ready");
  server = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3148",
    ],
    {
      windowsHide: true,
      env: { ...process.env, NODE_ENV: "production" },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  server.stderr.on("data", (b) =>
    console.log(
      "QA server",
      String(b)
        .split("\n")[0]
        .replace(/postgres\S+/g, "hidden")
        .slice(0, 95),
    ),
  );
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw Error("Test server did not start");
    await new Promise((r) => setTimeout(r, 500));
    try {
      const r = await fetch(base + "/pans-icon.svg");
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
  }
  assert(ready, "Local test server unavailable");

  const origin = "http://localhost:3000";
  let requests = 0;
  async function call(s, path, data?, expected = 200) {
    const r = await fetch(base + path, {
      method: data ? "POST" : "GET",
      headers: { cookie: s.cookie, origin, "content-type": "application/json" },
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(55000),
      redirect: "manual",
    });
    const body = await r.text();
    requests++;
    if (r.status !== expected) throw Error(path + " " + r.status);
    if (path.endsWith("/login")) {
      s.cookie = r.headers.get("set-cookie")?.split(";")[0];
      assert(s.cookie);
      return;
    }
    if (path.startsWith("/api/")) return body ? JSON.parse(body) : null;
    assert(
      body.includes(
        "Lesson " +
          (path.includes("lesson=")
            ? path.split("lesson=")[1].split("&")[0]
            : "1"),
      ) &&
        !body.includes("NEXT_HTTP_ERROR_FALLBACK") &&
        !body.includes('digest":"'),
      path + " missing expected lesson",
    );
    return body;
  }
  const login = (s) =>
    call(s, "/api/users/login", { email: s.name + "@example.test", password });
  async function wave(label, fn) {
    const stats = await Promise.allSettled(
      students.map(async (s) => {
        const t = performance.now();
        await fn(s);
        return Math.round(performance.now() - t);
      }),
    );
    const bad = stats.filter((x) => x.status === "rejected");
    if (bad.length)
      throw Error(
        label +
          " failed " +
          bad.length +
          " " +
          bad[0].reason.message.slice(0, 110),
      );
    const ms = stats.map((x) => x.value).sort((a, b) => a - b);
    console.log(
      "QA",
      label,
      "median",
      Math.round((ms[4] + ms[5]) / 2),
      "max",
      ms[9],
    );
  }
  const admin = { name: "admin", cookie: "" };
  const t = Date.now();
  await login(admin);
  console.log("QA cold admin login", Date.now() - t);
  await wave("login", login);
  assert.equal(new Set(students.map((s) => s.cookie)).size, 10);
  const save = (s, change) =>
    call(s, "/api/design-progress", {
      lesson: 3,
      viewer: s.id,
      preview: false,
      change,
    });
  const quiz = (s, n) =>
    save(s, {
      type: "quiz",
      token: s.token,
      answers: checks[0].map((q, k) => (q[4] + Number(k >= n)) % 3),
    });
  await wave("first-lesson", (s) => call(s, "/learn/web-design?lesson=1"));
  await wave("next", (s) => call(s, "/learn/web-design?lesson=2"));
  await wave("lesson3", (s) => call(s, "/learn/web-design?lesson=3"));
  await wave("position", (s) =>
    save(s, { type: "video", seconds: 40 + s.index }),
  );
  await wave("complete", (s) =>
    call(s, "/api/hub/complete-lesson", { lesson: 3 }),
  );
  await wave("assessment", async (s) => {
    const html = await call(s, "/learn/web-design?lesson=3&assessment=1");
    assert.equal((html.match(/<fieldset/g) || []).length, 10);
  });
  await wave("submit", async (s) =>
    assert.equal((await quiz(s, s.index)).score, s.index),
  );
  await wave("retry-same-token", async (s) =>
    assert.equal((await quiz(s, s.index)).count, 1),
  );
  await wave("retake", async (s) => {
    s.token = randomUUID();
    assert.equal((await quiz(s, 10 - s.index)).score, 10 - s.index);
  });
  await wave("checklist", (s) =>
    save(s, { type: "task", index: 0, value: true }),
  );
  await wave("resume", (s) => call(s, "/learn/web-design?lesson=3"));
  await wave("report-denied", (s) =>
    call(s, "/api/design-report", undefined, 403),
  );
  await wave("default-lesson", (s) => call(s, "/learn/web-design"));
  await wave("repeat-complete", (s) =>
    call(s, "/api/hub/complete-lesson", { lesson: 3 }),
  );
  await wave("wrong-owner", (s) =>
    call(
      s,
      "/api/design-progress",
      {
        lesson: 3,
        viewer: s.id === 11 ? 2 : s.id + 1,
        preview: false,
        change: { type: "video", seconds: 900 },
      },
      403,
    ),
  );
  await wave("mixed", (s) =>
    s.index % 2
      ? call(s, "/learn/web-design?lesson=3")
      : save(s, { type: "video", seconds: 40 + s.index }),
  );
  const tm = Date.now();
  const report = await call(admin, "/api/design-report");
  console.log("QA admin report", Date.now() - tm);
  assert.equal(report.length, 10);
  const conn = new Client({ connectionString: url.href });
  await conn.connect();
  try {
    assert.equal(
      (
        await conn.query(
          "select count(*)::int as n from rate_limits where count=2",
        )
      ).rows[0].n,
      10,
    );
    const states = (
      await conn.query("select snapshot,owner_id from learning_state")
    ).rows;
    assert.equal(states.length, 10);
    for (const s of students) {
      const row = report.find((r) => r.id === s.id);
      assert.equal(row.completed, 1);
      assert.equal(row.attempts["1"], 2);
      assert.equal(row.latest["1"], 10 - s.index);
      assert.equal(row.best["1"], Math.max(s.index, 10 - s.index));
      assert.equal(row.tasks, 1);
      const state = states.find((r) => r.owner_id === s.id).snapshot;
      assert.equal(state.positions[3], 40 + s.index);
    }
    for (const table of ["assessment_attempts", "progress"])
      assert.equal(
        (await conn.query("select count(*)::int as n from " + table)).rows[0].n,
        table === "progress" ? 10 : 20,
      );
  } finally {
    await conn.end();
  }
  console.log(
    "QA PASS HTTP",
    requests,
    "accounts 10, 20 attempts, 10 completions, 10 positions, 10 tasks",
  );
} catch (e) {
  console.log(
    "QA failure",
    e.name,
    JSON.stringify(e.message.slice(0, 160)),
    e.stack.split("\n").find((x) => x.includes("mts")),
  );
  process.exitCode = 1;
} finally {
  if (server) {
    server.kill();
    await new Promise((r) => setTimeout(r, 1800));
  }
  if (db) await shutdown(db);
  if (/^pans_load10_[0-9]+$/.test(name) && url.hostname === "127.0.0.1")
    await parent.query("DROP DATABASE " + name + " WITH (FORCE)");
  await parent.end();
}
process.exit(process.exitCode || 0);
