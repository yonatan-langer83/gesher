#!/usr/bin/env node
// Bundles the demo page's browser code (ui-src/demo-host.ts) into ui/demo-host.js.
import { build } from "esbuild";
await build({
  entryPoints: ["ui-src/demo-host.ts"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  outfile: "ui/demo-host.js",
  legalComments: "none",
  logLevel: "warning",
});
