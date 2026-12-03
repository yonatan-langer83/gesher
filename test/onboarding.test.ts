import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CONNECTORS } from "../src/connectors/index.js";
import { KNOWLEDGE_SECTIONS, PassportSchema, STAGES, stageProblems, type Passport } from "../src/core/passport.js";
import { CAPABILITIES, capabilityTools, DEVICE_KINDS } from "../src/core/types.js";
import { buildAll } from "../src/server.js";
import { renderApiOverview } from "../src/api-overview.js";
import { tmpdir } from "node:os";

/**
 * The onboarding protocol, enforced (docs/ONBOARDING.md). Each test names the rule it guards,
 * so a failure says exactly which onboarding step is missing.
 */

const ROOT = process.cwd();
const PROVIDERS = join(ROOT, "providers");
const ids = readdirSync(PROVIDERS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const passports = new Map<string, Passport>();
const atLeast = (p: Passport, s: (typeof STAGES)[number]) => STAGES.indexOf(p.stage) >= STAGES.indexOf(s);

test("every provider folder has a valid passport whose id is the folder name", () => {
  for (const id of ids) {
    const file = join(PROVIDERS, id, "passport.json");
    assert.ok(existsSync(file), `providers/${id}/passport.json missing`);
    const parsed = PassportSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
    assert.ok(parsed.success, `providers/${id}/passport.json: ${parsed.success ? "" : parsed.error.message}`);
    assert.equal(parsed.data.id, id);
    passports.set(id, parsed.data);
  }
});

test("stages are passed in order, each with a date, with what the stage requires", () => {
  for (const p of passports.values()) assert.deepEqual(stageProblems(p), [], p.id);
});

test("every knowledge file has the standard sections", () => {
  for (const id of ids) {
    const file = join(PROVIDERS, id, "knowledge.md");
    assert.ok(existsSync(file), `providers/${id}/knowledge.md missing`);
    const lines = readFileSync(file, "utf8").split("\n");
    for (const h of KNOWLEDGE_SECTIONS) assert.ok(lines.some((l) => l.startsWith(h)), `providers/${id}/knowledge.md: missing "${h}"`);
  }
});

test("no code before the spec: a connector exists exactly for providers at stage build or later", () => {
  for (const id of Object.keys(CONNECTORS)) {
    const p = passports.get(id);
    assert.ok(p, `connector "${id}" has no providers/${id}/passport.json (research and spec come first)`);
    assert.ok(atLeast(p, "build"), `connector "${id}" exists but its passport is only at "${p.stage}"`);
  }
  for (const p of passports.values()) {
    if (atLeast(p, "build")) assert.ok(CONNECTORS[p.id], `passport "${p.id}" says "${p.stage}" but there is no connector`);
  }
});

test("passport matches the code: tools, capabilities and kinds", () => {
  for (const p of passports.values()) {
    if (!atLeast(p, "build")) continue;
    const { tools, directory } = buildAll({ connectors: { [p.id]: p.sample_config } }, { dataDir: tmpdir() });
    const own = tools.map((t) => t.name).filter((n) => !n.startsWith("gesher_"));
    assert.deepEqual([...own].sort(), [...p.tools].sort(), `${p.id}: passport "tools" differs from the connector`);
    const caps = new Set(directory.flatMap((d) => CAPABILITIES.filter((c) => d.capabilities?.[c])));
    assert.deepEqual([...caps].sort(), [...p.capabilities].sort(), `${p.id}: passport "capabilities" differs from devices()`);
    for (const d of directory) {
      assert.ok(p.kinds.includes(d.kind), `${p.id}: kind "${d.kind}" of sample device "${d.id}" is not in passport "kinds"`);
      for (const tool of capabilityTools(d.capabilities)) {
        assert.ok(own.includes(tool), `${p.id}: a capability points to unknown tool ${tool}`);
      }
    }
  }
});

test("no conflicts: tool names carry the provider prefix and are unique; gesher_ is reserved", () => {
  const seen = new Map<string, string>();
  for (const p of passports.values()) {
    for (const name of p.tools) {
      assert.ok(name.startsWith(`${p.id}_`), `${name} must start with "${p.id}_"`);
      assert.ok(!seen.has(name), `${name} is claimed by ${seen.get(name)} and ${p.id}`);
      seen.set(name, p.id);
    }
  }
  assert.ok(!passports.has("gesher"), '"gesher" is reserved for shared tools');
});

test("shared vocabulary: kinds come from the shared list", () => {
  for (const p of passports.values()) {
    for (const k of p.kinds) assert.ok((DEVICE_KINDS as readonly string[]).includes(k), `${p.id}: kind "${k}" is new; add it to DEVICE_KINDS (and the panel texts) first`);
  }
});

test("recorded answers: every listed fixture exists and says where it comes from", () => {
  for (const p of passports.values()) {
    for (const e of p.endpoints) {
      if (e.fixture === null) continue;
      const file = join(PROVIDERS, p.id, "fixtures", e.fixture);
      assert.ok(existsSync(file), `${p.id}: ${e.method} ${e.path} → fixtures/${e.fixture} missing`);
      assert.match(JSON.parse(readFileSync(file, "utf8"))._source, /^(REAL|DERIVED)/, file);
    }
    if (atLeast(p, "verified")) {
      const real = p.endpoints.some((e) => e.fixture && /^REAL/.test(JSON.parse(readFileSync(join(PROVIDERS, p.id, "fixtures", e.fixture), "utf8"))._source));
      assert.ok(real, `${p.id}: "verified" needs at least one REAL recorded answer`);
    }
  }
});

test("languages: every locale has a language passport with its text direction", () => {
  const dir = join(ROOT, "locales");
  for (const code of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
    const file = join(dir, code, "language.json");
    assert.ok(existsSync(file), `locales/${code}/language.json missing`);
    const info = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(info.code, code);
    assert.ok(["ltr", "rtl"].includes(info.dir), `${code}: dir must be ltr or rtl`);
    assert.ok(["source", "draft", "reviewed"].includes(info.status), `${code}: status`);
    assert.ok(["monday", "sunday", "saturday"].includes(info.week_starts), `${code}: week_starts`);
    if (info.status === "reviewed") assert.ok(info.reviewed_by.length > 0, `${code}: reviewed needs a reviewer`);
  }
});

test("docs/API.md is up to date (run: npm run docs:api)", async () => {
  // Windows checkouts may turn line endings into CRLF; the content is what matters.
  assert.equal(readFileSync(join(ROOT, "docs", "API.md"), "utf8").replace(/\r\n/g, "\n"), await renderApiOverview(ROOT));
});

test("one version everywhere: package.json, server.json (MCP Registry), the server, and the registry name", async () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const server = JSON.parse(readFileSync(join(ROOT, "server.json"), "utf8"));
  const { VERSION } = await import("../src/server.js");
  assert.equal(server.version, pkg.version);
  assert.ok(server.packages.every((p: { version: string; identifier: string }) => p.version === pkg.version && p.identifier === pkg.name));
  assert.equal(VERSION, pkg.version);
  assert.equal(pkg.mcpName, server.name, "the MCP Registry checks that mcpName matches server.json");
  assert.equal(pkg.bin.gesher, "dist/src/cli.js");
  assert.ok(server.description.length <= 100, `server.json description: ${server.description.length} characters, the MCP Registry allows 100`);
});
