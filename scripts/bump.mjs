#!/usr/bin/env node
// One version everywhere: npm run bump 0.4.1
// Updates package.json, package-lock.json, server.json and VERSION in src/server.ts.
import { readFileSync, writeFileSync } from "node:fs";

const v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v ?? "")) {
  console.error("Usage: npm run bump <major.minor.patch>");
  process.exit(1);
}
const json = (f, edit) => {
  const d = JSON.parse(readFileSync(f, "utf8"));
  edit(d);
  writeFileSync(f, JSON.stringify(d, null, 2) + "\n");
};
json("package.json", (d) => (d.version = v));
json("package-lock.json", (d) => {
  d.version = v;
  d.packages[""].version = v;
});
json("server.json", (d) => {
  d.version = v;
  for (const p of d.packages) p.version = v;
});
const src = readFileSync("src/server.ts", "utf8").replace(/export const VERSION = "[^"]+";/, `export const VERSION = "${v}";`);
writeFileSync("src/server.ts", src);
console.log(`Version ${v}. Next: npm test, commit, then: git tag v${v} && git push origin v${v}`);
