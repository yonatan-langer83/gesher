#!/usr/bin/env node
// Capture REAL answers from Shelly Gen2+ devices, READ-ONLY, as test fixtures.
// Usage:  npm run capture:shelly            (uses config.json or GESHER_CONFIG)
// Writes: providers/shelly/fixtures/captured/<date>.<device>.<method>.json
// Nothing is switched or changed: only Shelly.GetDeviceInfo, Switch.GetStatus and Schedule.List.
// MAC addresses, device ids, names, IPs and auth fields are removed from the saved answers.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const configPath = process.env.GESHER_CONFIG ?? "config.json";
const cfg = JSON.parse(readFileSync(configPath, "utf8").replace(/^﻿/, ""));
const devices = cfg.connectors?.shelly?.devices;
if (!devices) {
  console.error(`No "shelly" section in ${configPath}`);
  process.exit(1);
}
const outDir = join("providers", "shelly", "fixtures", "captured");
mkdirSync(outDir, { recursive: true });
const date = new Date().toISOString().slice(0, 10);
const SECRET = /^(mac|id|name|auth_domain|auth_en|key|ip|ssid|sta_ip)$/i;
const scrub = (v) =>
  Array.isArray(v) ? v.map(scrub)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET.test(k) && typeof x !== "number" ? "<removed>" : scrub(x)]))
  : v;

for (const d of devices) {
  const ch = d.channel ?? 0;
  for (const [method, query] of [["Shelly.GetDeviceInfo", ""], ["Switch.GetStatus", `?id=${ch}`], ["Schedule.List", ""]]) {
    let status = 0, response = null;
    try {
      const res = await fetch(`http://${d.host}/rpc/${method}${query}`);
      status = res.status;
      response = scrub(await res.json().catch(() => null));
    } catch (e) {
      response = { error: String(e.message ?? e).replace(d.host, "<host>") };
    }
    const fixture = {
      _source: `REAL: captured ${new Date().toISOString()} from a Shelly device via local RPC (npm run capture:shelly)`,
      request: { method: "GET", path: `/rpc/${method}`, query: query ? { id: ch } : {} },
      status,
      response,
    };
    const file = join(outDir, `${date}.${d.id}.${method}.json`);
    writeFileSync(file, JSON.stringify(fixture, null, 2) + "\n");
    console.log(`${status}  ${file}`);
  }
}
console.log("Done. Check the files, then attach them to a Device test report on GitHub.");
