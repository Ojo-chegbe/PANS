// Read-only benchmark for a compiled localhost preview. No account cookies.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
const base = "http://localhost:3000";
const chrome =
  process.env.CHROME_PATH ||
  "C:/Program Files/Google/Chrome/Application/chrome.exe";
const browser = await chromium.launch({
  headless: true,
  executablePath: existsSync(chrome) ? chrome : undefined,
});
const errors = [];
try {
  for (const mobile of [false, true]) {
    const p = await browser.newPage({
      viewport: { width: mobile ? 390 : 1400, height: 860 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    const mode = mobile ? "mobile" : "desktop";
    const c = await p.context().newCDPSession(p);
    if (mobile) {
      await c.send("Network.enable");
      await c.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 90,
        downloadThroughput: 1600000,
        uploadThroughput: 500000,
      });
      await c.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    }
    p.on("pageerror", (e) => errors.push(e.name));
    p.on("response", (r) => {
      const u = new URL(r.url());
      if (u.origin === base && r.status() >= 400)
        errors.push([r.status(), u.pathname]);
    });
    let baskets = 0;
    p.on("request", (r) => {
      if (new URL(r.url()).pathname === "/api/basket") baskets++;
    });
    await p.goto(base + "/store");
    await p.waitForSelector("h1");
    await p.waitForTimeout(1100);
    for (const path of [
      "/store/web-design",
      "/store",
      "/store/web-design",
      "/store",
    ]) {
      const a = p.locator('a[href="' + path + '"]:visible').first();
      await a.scrollIntoViewIfNeeded({ timeout: 9500 });
      await p.waitForTimeout(300);
      const t = Date.now();
      await a.click({ timeout: 8500 });
      await p.waitForURL(base + path, { timeout: 15000 });
      await p
        .locator("h1:visible")
        .filter({
          hasText:
            path === "/store"
              ? /little investment/i
              : /web design from scratch/i,
        })
        .first()
        .waitFor({ timeout: 10000 });
      console.log(mode, path, Date.now() - t, "ms");
    }
    await p.waitForTimeout(500);
    console.log(mode, "guest basket checks", baskets);
    await p.close();
  }
  for (const path of [
    "/",
    "/store",
    "/store/web-design",
    "/learn/web-design",
    "/resources",
    "/api/design-report",
  ]) {
    const t = Date.now();
    const r = await fetch(base + path, {
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
    });
    const body = await r.text();
    assert.equal(r.status, path === "/api/design-report" ? 403 : 200, path);
    assert(!body.includes("X-Amz-Signature"), path);
    console.log("HTTP", path, r.status, Date.now() - t, "ms");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
