#!/usr/bin/env node
// Writes docs/API.md from the built code (run `npm run build` first; `npm run docs:api` does both).
import { writeFileSync } from "node:fs";
import { renderApiOverview } from "../dist/src/api-overview.js";
writeFileSync("docs/API.md", await renderApiOverview());
console.log("docs/API.md updated");
