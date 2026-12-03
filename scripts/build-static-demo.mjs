#!/usr/bin/env node
// Builds the free, static Hugging Face Space.
//   ui/demo-static.js   the whole demo for the browser (shipped in the npm package, served by jsDelivr)
//   build/space/        index.html (loads that file from jsDelivr for this exact version) + README.md
// Gesher runs in the visitor's browser: Node modules are replaced by small in-memory stand-ins
// (ui-src/shims), and Gesher's own files (texts, panel, MCP Apps library) are embedded.
import { build } from "esbuild";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const out = join("build", "space");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const files = {};
for (const lang of readdirSync("locales")) for (const f of readdirSync(join("locales", lang))) files[`/pkg/locales/${lang}/${f}`] = readFileSync(join("locales", lang, f), "utf8");
files["/pkg/ui/panel.html"] = readFileSync("ui/panel.html", "utf8");
files["/pkg/vendor/app-with-deps.js"] = readFileSync(createRequire(import.meta.url).resolve("@modelcontextprotocol/ext-apps/app-with-deps"), "utf8");

const shim = (name) => join(process.cwd(), "ui-src", "shims", name);
await build({
  entryPoints: ["ui-src/browser-demo.ts"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "none",
  outfile: join("ui", "demo-static.js"),
  alias: {
    "node:fs": shim("fs.ts"),
    "node:path": shim("path.ts"),
    "node:os": shim("node-misc.ts"),
    "node:url": shim("node-misc.ts"),
    "node:module": shim("node-misc.ts"),
  },
  define: { __GESHER_FILES__: JSON.stringify(files) },
  banner: { js: 'globalThis.process ??= { env: {}, cwd: () => "/" };' },
  logLevel: "warning",
});
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const cdn = `https://cdn.jsdelivr.net/npm/gesher@${version}/ui/demo-static.js`;
const page = readFileSync("ui/demo.html", "utf8").replace('src="./demo-host.js"', `src="${cdn}" crossorigin="anonymous"`);
if (!page.includes(cdn)) throw new Error("demo.html: script tag not found");
writeFileSync(join(out, "index.html"), page);
cpSync(join("space", "README.md"), join(out, "README.md"));
console.log(`Built ${out}`);
