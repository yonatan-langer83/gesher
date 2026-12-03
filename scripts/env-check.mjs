// npm run env:check — the .env.schema is valid, and every environment variable the code reads is in it.
// Varlock's anonymous usage analytics are switched off for this run.
import { spawnSync } from "node:child_process";

const env = { ...process.env, VARLOCK_TELEMETRY_DISABLED: "1", DO_NOT_TRACK: "1" };
for (const args of [["load", "--compact"], ["audit", "src"]]) {
  const r = spawnSync("npx", ["--no-install", "varlock", ...args], { stdio: "inherit", env, shell: process.platform === "win32" });
  if (r.status !== 0) {
    console.error(`env:check failed at "varlock ${args.join(" ")}" (see docs/design/SECRETS.md)`);
    process.exit(r.status ?? 1);
  }
}
