#!/usr/bin/env node
// Where every provider stands in the onboarding protocol, what's next, and which API checks are due.
// Run: npm run providers
import { loadPassports } from "../dist/src/api-overview.js";
import { STAGES } from "../dist/src/core/passport.js";

const NEXT = {
  research: "write the spec: endpoints, answers, capabilities, risks (docs/ONBOARDING.md, stage 2)",
  spec: "get the spec approved, then build the connector (stage 3)",
  build: "test on a real device and record answers: npm run capture:<id> (stage 4)",
  verified: "publish: README, version, announcement (stage 5)",
  published: "keep it current: re-check the API every review period",
};
const today = new Date();
const rows = loadPassports().map((p) => {
  const due = new Date(p.api.checked);
  due.setDate(due.getDate() + p.review_every_days);
  const overdue = due < today;
  return { p, due: due.toISOString().slice(0, 10), overdue };
});
for (const { p, due, overdue } of rows) {
  const bar = STAGES.map((s) => (STAGES.indexOf(s) <= STAGES.indexOf(p.stage) ? "■" : "□")).join("");
  console.log(`${bar}  ${p.vendor.padEnd(12)} ${p.stage.padEnd(10)} API check ${overdue ? "OVERDUE since" : "due"} ${due}`);
  console.log(`      next: ${NEXT[p.stage]}`);
}
