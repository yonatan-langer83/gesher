#!/usr/bin/env node
// Capture REAL answers from the Switcher bridge, READ-ONLY, as test fixtures.
// Usage:  npm run capture:switcher            (uses config.json or GESHER_CONFIG)
// Writes: providers/switcher/fixtures/captured/<date>.<device>.<endpoint>.json
// Nothing is switched or changed: only get_state, get_breeze_state and get_schedules are called.
// Device id, IP and login key are removed from the saved request.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const configPath = process.env.GESHER_CONFIG ?? "config.json";
const raw = readFileSync(configPath, "utf8").replace(/^﻿/, "");
const cfg = JSON.parse(raw);
const sw = cfg.connectors?.switcher;
if (!sw) {
  console.error(`No "switcher" section in ${configPath}`);
  process.exit(1);
}
const base = sw.bridgeUrl.replace(/\/$/, "");
const outDir = join("providers", "switcher", "fixtures", "captured");
mkdirSync(outDir, { recursive: true });
const date = new Date().toISOString().slice(0, 10);

for (const d of sw.devices ?? []) {
  const endpoints = d.type === "breeze" ? ["get_breeze_state"] : ["get_state", "get_schedules"];
  for (const ep of endpoints) {
    const q = new URLSearchParams({ type: d.type, id: d.deviceId, ip: d.ip });
    if (d.key) q.set("key", d.key);
    const res = await fetch(`${base}/switcher/${ep}?${q}`);
    const response = await res.json().catch(() => null);
    const fixture = {
      _source: `REAL: captured ${new Date().toISOString()} from device type "${d.type}" via switcher_webapi (npm run capture:switcher)`,
      request: { method: "GET", path: `/switcher/${ep}`, query: { type: d.type, id: "<device id>", ip: "<ip>", key: "<login key>" } },
      status: res.status,
      response,
    };
    const file = join(outDir, `${date}.${d.id}.${ep}.json`);
    writeFileSync(file, JSON.stringify(fixture, null, 2) + "\n");
    const keys = Array.isArray(response) ? `list of ${response.length}` : Object.keys(response ?? {}).sort().join(", ");
    console.log(`${res.status}  ${file}  [${keys}]`);
  }
}
console.log("Done. Compare with providers/switcher/fixtures/*.json and update the fixtures marked DERIVED.");
