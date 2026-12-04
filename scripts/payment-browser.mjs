import { spawn } from "node:child_process";
const child = spawn(
  process.execPath,
  [
    "node_modules/tsx/dist/cli.mjs",
    "--test",
    "--test-name-pattern=browser purchase flow",
    "tests/integration.test.ts",
  ],
  {
    stdio: "inherit",
    env: { ...process.env, PANS_PAYMENT_BROWSER: "1" },
  },
);
child.on("exit", (code) => process.exit(code ?? 1));
child.on("error", () => process.exit(1));
