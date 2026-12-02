import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { decide, LoopGuard } from "../src/core/policy.js";
import type { AppConfig } from "../src/core/config.js";

/** Fake vendor APIs: records every request and answers like the real device would. */
function fakeFetch() {
  const calls: string[] = [];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    let body: unknown = {};
    if (url.includes("Switch.GetStatus")) body = { output: true, apower: 2950.4, voltage: 231.2, aenergy: { total: 1234 } };
    if (url.includes("Switch.Set")) body = { was_on: false };
    if (url.includes("currentPowerFlow"))
      body = { siteCurrentPowerFlow: { unit: "kW", PV: { currentPower: 4.2 }, LOAD: { currentPower: 1.1 }, GRID: { currentPower: 0 } } };
    if (url.includes("/users/me/pods"))
      body = { result: [{ id: "ab12", room: { name: "Living room" }, acState: { on: false, mode: "cool", targetTemperature: 24, temperatureUnit: "C", fanLevel: "auto" }, measurements: { temperature: 28.5, humidity: 60 } }] };
    if (url.includes("/acStates")) body = { status: "success" };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { impl, calls };
}

const config: AppConfig = {
  limits: { boilerMaxMinutes: 60 },
  connectors: {
    shelly: { devices: [{ id: "boiler", name: "Dud shemesh", host: "192.168.1.50", role: "boiler" }] },
    sensibo: { apiKey: "SECRET" },
    solaredge: { apiKey: "SECRET", siteId: "123" },
  },
};

async function connect(cfg: AppConfig) {
  const f = fakeFetch();
  const server = createServer(cfg, f.impl);
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: r.content[0]!.text, isError: r.isError === true };
  };
  return { client, call, calls: f.calls };
}

test("policy: read allowed, write asks, critical denied and never loosened to allow", () => {
  assert.equal(decide("solaredge_power_now", "read"), "allow");
  assert.equal(decide("shelly_set_switch", "write"), "ask");
  assert.equal(decide("palgate_open", "critical"), "deny");
  assert.equal(decide("palgate_open", "critical", { "palgate_*": "allow" }), "ask");
  assert.equal(decide("sensibo_set_ac", "write", { "sensibo_*": "allow" }), "allow");
  assert.equal(decide("sensibo_set_ac", "write", { "sensibo_*": "allow", "sensibo_set_ac": "deny" }), "deny");
});

test("loop guard blocks the 4th identical call within the window", () => {
  let t = 0;
  const g = new LoopGuard(3, 60_000, () => t);
  assert.equal(g.check("x", { a: 1 }), false);
  assert.equal(g.check("x", { a: 1 }), false);
  assert.equal(g.check("x", { a: 1 }), false);
  assert.equal(g.check("x", { a: 1 }), true);
  t = 61_000;
  assert.equal(g.check("x", { a: 1 }), false);
});

test("all tools are listed", async () => {
  const { client } = await connect(config);
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "sensibo_list_acs", "sensibo_set_ac", "shelly_get_status", "shelly_list_devices",
    "shelly_set_switch", "solaredge_overview", "solaredge_power_now",
  ]);
});

test("solar surplus is computed", async () => {
  const { call } = await connect(config);
  const r = JSON.parse((await call("solaredge_power_now")).text);
  assert.equal(r.surplus, 3.1);
});

test("write tool asks for confirmation first and does not touch the device", async () => {
  const { call, calls } = await connect(config);
  const r = await call("shelly_set_switch", { device: "boiler", on: true, minutes: 30 });
  assert.match(r.text, /Confirmation needed/);
  assert.equal(calls.some((c) => c.includes("Switch.Set")), false);
});

test("confirmed boiler command uses the hardware auto-off timer", async () => {
  const { call, calls } = await connect(config);
  const r = await call("shelly_set_switch", { device: "boiler", on: true, minutes: 30, confirm: true });
  assert.equal(r.isError, false);
  assert.ok(calls.some((c) => c.includes("Switch.Set?id=0&on=true&toggle_after=1800")));
});

test("boiler runtime above the limit is refused", async () => {
  const { call, calls } = await connect(config);
  const r = await call("shelly_set_switch", { device: "boiler", on: true, minutes: 240, confirm: true });
  assert.equal(r.isError, true);
  assert.match(r.text, /Safety limit/);
  assert.equal(calls.some((c) => c.includes("Switch.Set")), false);
});

test("AC temperature outside limits is refused; valid change keeps other fields", async () => {
  const { call, calls } = await connect(config);
  const bad = await call("sensibo_set_ac", { id: "ab12", target_temperature_c: 10, confirm: true });
  assert.match(bad.text, /outside the allowed range/);
  const ok = JSON.parse((await call("sensibo_set_ac", { id: "ab12", on: true, target_temperature_c: 23, confirm: true })).text);
  assert.deepEqual(ok.requested, { on: true, mode: "cool", targetTemperature: 23, temperatureUnit: "C", fanLevel: "auto" });
  assert.ok(calls.some((c) => c.startsWith("POST") && c.includes("/pods/ab12/acStates")));
});

test("denied tools are hidden; API keys never appear in errors", async () => {
  const { client } = await connect({ ...config, policy: { "shelly_set_switch": "deny" } });
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.equal(names.includes("shelly_set_switch"), false);

  const failing = (async () => new Response("bad key", { status: 403 })) as typeof fetch;
  const server = createServer(config, failing);
  const c = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), c.connect(b)]);
  const r = (await c.callTool({ name: "solaredge_overview", arguments: {} })) as { content: { text: string }[] };
  assert.doesNotMatch(r.content[0]!.text, /SECRET/);
  assert.match(r.content[0]!.text, /api_key=\*\*\*/);
});
