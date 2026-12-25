import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const url = new URL(
  process.env.NEXT_PUBLIC_SERVER_URL || "http://localhost:3000",
);
if (!["localhost", "127.0.0.1"].includes(url.hostname))
  throw new Error("Local preview requires a loopback NEXT_PUBLIC_SERVER_URL.");
if (!existsSync(".next/BUILD_ID"))
  throw new Error("Run npm run build before starting the compiled preview.");
const child = spawn(
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    "start",
    "--hostname",
    "127.0.0.1",
    "--port",
    url.port || "3000",
  ],
  {
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "production", PANS_LOCAL_PREVIEW: "1" },
  },
);
child.on("exit", (code) => process.exit(code || 0));
process.on("SIGINT", () => child.kill("SIGINT"));
process.on("SIGTERM", () => child.kill("SIGTERM"));

// Warm public pages on this local process only. Never send session cookies,
// call remote deployments or follow a redirect to an external destination.
async function warmPreview() {
  const base = "http://127.0.0.1:" + (url.port || 3000);
  for (const path of [
    "/",
    "/store",
    "/store/web-design",
    "/learn/web-design",
  ]) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      const r = await fetch(base + path, {
        redirect: "manual",
        signal: AbortSignal.timeout(20000),
      });
      await r.arrayBuffer();
      if (!r.ok) console.warn("Preview warm-up", path, r.status);
    } catch {
      console.warn("Preview warm-up skipped", path);
    }
  }
  console.log("Local public page warm-up finished.");
}
setTimeout(() => void warmPreview(), 2500).unref();
