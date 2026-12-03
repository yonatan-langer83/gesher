#!/usr/bin/env node
// Builds the one-click Claude Desktop extension: gesher-<version>.mcpb
// Run after `npm run build`. Uses the official packer (@anthropic-ai/mcpb).
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const out = join("build", "mcpb");
rmSync("build", { recursive: true, force: true });
mkdirSync(join(out, "server"), { recursive: true });

const manifest = JSON.parse(readFileSync(join("mcpb", "manifest.json"), "utf8"));
manifest.version = pkg.version; // one version everywhere
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
for (const p of ["dist/src", "ui", "locales", "LICENSE", "README.md", "README.he.md"]) cpSync(p, join(out, "server", p), { recursive: true });
const runtime = { name: pkg.name, version: pkg.version, type: pkg.type, dependencies: pkg.dependencies, license: pkg.license };
writeFileSync(join(out, "server", "package.json"), JSON.stringify(runtime, null, 2) + "\n");
execSync("npm install --omit=dev --ignore-scripts --no-audit --no-fund", { cwd: join(out, "server"), stdio: "inherit" });

const file = `gesher-${pkg.version}.mcpb`;
execSync(`npx -y @anthropic-ai/mcpb@2 validate ${join(out, "manifest.json")}`, { stdio: "inherit" });
execSync(`npx -y @anthropic-ai/mcpb@2 pack ${out} ${join("build", file)}`, { stdio: "inherit" });
console.log(`Built build/${file}`);
