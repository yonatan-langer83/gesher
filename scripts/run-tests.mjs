// Runs the test suite and fails when any test is skipped or marked todo:
// a skipped test proves nothing, so it counts as a failure.
import { spawnSync } from "node:child_process";

const run = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "dist/test/*.test.js"], {
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
});
process.stdout.write(run.stdout ?? "");
process.stderr.write(run.stderr ?? "");

const count = (name) => Number(new RegExp(`^# ${name} (\\d+)$`, "m").exec(run.stdout ?? "")?.[1] ?? NaN);
const skipped = count("skipped");
const todo = count("todo");

if (run.status !== 0) process.exit(run.status ?? 1);
if (!(skipped === 0 && todo === 0)) {
  console.error(`\nTests skipped: ${skipped}, todo: ${todo}. Skipped tests count as failed: remove the skip or fix the test.`);
  process.exit(1);
}
