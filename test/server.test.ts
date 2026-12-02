import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { decide, LoopGuard } from "../src/core/policy.js";
import { loadConfig, type AppConfig } from "../src/core/config.js";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Fake vendor APIs: records every request and answers like the real device would. */
function fakeFetch() {
  const calls: string[] = [];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}${init?.body ? " " + String(init.body) : ""}`);
    let body: unknown = {};
    if (url.includes("Switch.GetStatus")) body = { output: true, apower: 2950.4, voltage: 231.2, aenergy: { total: 1234 } };
    if (url.includes("Switch.Set")) body = { was_on: false };
    if (url.includes("currentPowerFlow"))
      body = { siteCurrentPowerFlow: { unit: "kW", PV: { currentPower: 4.2 }, LOAD: { currentPower: 1.1 }, GRID: { currentPower: 0 } } };
    if (url.includes("/users/me/pods"))
      body = { result: [{ id: "ab12", room: { name: "Living room" }, acState: { on: false, mode: "cool", targetTemperature: 24, temperatureUnit: "C", fanLevel: "auto" }, measurements: { temperature: 28.5, humidity: 60 } }] };
    if (url.includes("/acStates")) body = { status: "success" };
    if (url.includes("/switcher/get_state")) body = { state: "ON", power_consumption: 2800, electric_current: 12.1, time_left: "00:44:59", auto_shutdown: "03:00:00" };
    if (url.includes("/switcher/turn_")) body = { successful: true };
    if (url.includes("/switcher/get_schedules"))
      body = [{ schedule_id: "0", recurring: true, days: ["SUNDAY", "MONDAY"], start_time: "06:00", end_time: "06:45", duration: "0:45:00", display: "x" }];
    if (url.includes("/switcher/create_schedule") || url.includes("/switcher/delete_schedule")) body = { successful: true };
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
    switcher: {
      bridgeUrl: "http://192.168.1.10:8000/",
      devices: [{ id: "dud", name: "Dud shemesh", type: "touch", deviceId: "a1b2c3", ip: "192.168.1.60", role: "boiler" }],
    },
  },
};

// Fixed clock for tests: Wednesday 2026-12-02, 19:30 local time.
const NOW = () => new Date(2026, 11, 2, 19, 30);

async function connect(cfg: AppConfig) {
  const f = fakeFetch();
  const server = createServer(cfg, f.impl, NOW);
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
    "switcher_create_schedule", "switcher_delete_schedule", "switcher_get_status",
    "switcher_list_devices", "switcher_list_schedules", "switcher_set_power",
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

test("switcher: status via the bridge, turn on with minutes in the body", async () => {
  const { call, calls } = await connect(config);
  const st = JSON.parse((await call("switcher_get_status", { device: "dud" })).text);
  assert.equal(st.on, true);
  assert.equal(st.power_w, 2800);
  assert.ok(calls.some((c) => c === "GET http://192.168.1.10:8000/switcher/get_state?type=touch&id=a1b2c3&ip=192.168.1.60"));
  const r = await call("switcher_set_power", { device: "dud", on: true, minutes: 45, confirm: true });
  assert.equal(r.isError, false);
  assert.ok(calls.some((c) => c.startsWith("POST http://192.168.1.10:8000/switcher/turn_on?type=touch")));
});

test("switcher: boiler limit applies here too", async () => {
  const { call, calls } = await connect(config);
  const r = await call("switcher_set_power", { device: "dud", on: true, minutes: 300, confirm: true });
  assert.equal(r.isError, true);
  assert.equal(calls.some((c) => c.includes("turn_on")), false);
});

test("hebrew: titles, confirmations, safety and errors come from the Hebrew catalog", async () => {
  const { client, call } = await connect({ ...config, language: "he" });
  const tools = (await client.listTools()).tools;
  assert.equal(tools.find((t) => t.name === "switcher_set_power")!.title, "הפעלה וכיבוי של מכשיר Switcher");
  assert.match((await call("shelly_set_switch", { device: "boiler", on: true })).text, /^נדרש אישור לפני: הפעלה וכיבוי של ממסר Shelly/);
  assert.equal(
    (await call("shelly_set_switch", { device: "boiler", on: true, minutes: 240, confirm: true })).text,
    "מגבלת בטיחות: זמן הפעלה של 240 דקות לדוד חורג מהמגבלה של 60 דקות.",
  );
  assert.match((await call("shelly_get_status", { device: "nope" })).text, /^המכשיר "nope" לא מוכר\. מכשירים מוגדרים: boiler\.$/);
});

test("config saved by Windows PowerShell (with a byte-order mark) still loads", () => {
  const file = join(mkdtempSync(join(tmpdir(), "gesher-")), "config.json");
  writeFileSync(file, "\uFEFF" + JSON.stringify({ language: "he", connectors: {} }));
  assert.equal(loadConfig(file).language, "he");
});

test("device may be omitted when only one is configured (empty arguments still work)", async () => {
  const { call, calls } = await connect(config);
  const st = JSON.parse((await call("switcher_get_status", {})).text);
  assert.equal(st.device, "dud");
  assert.equal(st.on, true);
  assert.ok(calls.some((c) => c.includes("/switcher/get_state?type=touch&id=a1b2c3")));
});

test("device is required when several are configured, with a translated message", async () => {
  const two: AppConfig = {
    ...config,
    language: "he",
    connectors: {
      shelly: {
        devices: [
          { id: "boiler", name: "Dud", host: "192.168.1.50", role: "boiler" },
          { id: "lights", name: "Lights", host: "192.168.1.51" },
        ],
      },
    },
  };
  const { call, calls } = await connect(two);
  const r = await call("shelly_get_status", {});
  assert.equal(r.isError, true);
  assert.equal(r.text, "מוגדרים כמה מכשירים. יש לבחור אחד מהם: boiler, lights.");
  assert.equal(calls.length, 0);
});

test("switcher schedules: list, one-time create (tomorrow 06:00), repeating, midnight wrap, delete", async () => {
  const { call, calls } = await connect(config);
  const list = JSON.parse((await call("switcher_list_schedules", {})).text);
  assert.deepEqual(list[0], { schedule_id: "0", start_time: "06:00", end_time: "06:45", duration: "0:45:00", days: ["SUNDAY", "MONDAY"], recurring: true });

  const ask = await call("switcher_create_schedule", { start: "06:00", duration_minutes: 45, days: ["Thursday"] });
  assert.match(ask.text, /Confirmation needed/);
  assert.equal(calls.some((c) => c.includes("create_schedule")), false);

  const weekly = JSON.parse((await call("switcher_create_schedule", { start: "06:00", duration_minutes: 45, days: ["Thursday"], confirm: true })).text);
  assert.equal(weekly.one_time, false);
  assert.equal(weekly.schedule_id, "0"); // read back from the device list
  assert.ok(calls.some((c) => c.startsWith("POST http://192.168.1.10:8000/switcher/create_schedule?type=touch") && c.endsWith(' {"start":"06:00","stop":"06:45","days":["Thursday"]}')));

  // 23:30–00:30 is not in the fake device's list: Gesher must say so instead of claiming success.
  const notSaved = await call("switcher_create_schedule", { start: "23:30", duration_minutes: 60, days: ["Friday"], confirm: true });
  assert.ok(calls.some((c) => c.endsWith(' {"start":"23:30","stop":"00:30","days":["Friday"]}')));
  assert.equal(notSaved.isError, true);
  assert.match(notSaved.text, /did not confirm the schedule 23:30–00:30/);

  // The fake device still lists schedule "0" after the delete: Gesher must report it.
  const notDeleted = await call("switcher_delete_schedule", { schedule_id: "0", confirm: true });
  assert.ok(calls.some((c) => c.startsWith("DELETE http://192.168.1.10:8000/switcher/delete_schedule") && c.endsWith(' {"schedule":"0"}')));
  assert.equal(notDeleted.isError, true);
  assert.match(notDeleted.text, /did not confirm deleting schedule 0/);
});

test("switcher schedules: boiler limit applies, invalid time is rejected before any device call", async () => {
  const { call, calls } = await connect(config);
  const tooLong = await call("switcher_create_schedule", { start: "06:00", duration_minutes: 120, confirm: true });
  assert.equal(tooLong.isError, true);
  assert.match(tooLong.text, /Safety limit/);
  const bad = await call("switcher_create_schedule", { start: "6am", duration_minutes: 30, confirm: true });
  assert.equal(bad.isError, true);
  assert.equal(calls.some((c) => c.includes("create_schedule")), false);
});

test("switcher schedules: one-time for a time already passed today is refused, with tomorrow's weekday", async () => {
  const { call, calls } = await connect({ ...config, language: "he" });
  const r = await call("switcher_create_schedule", { start: "06:00", duration_minutes: 45, confirm: true });
  assert.equal(r.isError, true);
  assert.equal(
    r.text,
    "תזמון חד־פעמי פועל רק היום, והשעה 06:00 כבר עברה. אפשר לבחור שעה מאוחרת יותר היום, או לקבוע לפי יום בשבוע (למחר: Thursday). תזמון לפי יום חוזר כל שבוע עד שמוחקים אותו.",
  );
  assert.equal(calls.some((c) => c.includes("create_schedule")), false);
  // later today is allowed (and sent as a one-time schedule)
  await call("switcher_create_schedule", { start: "21:00", duration_minutes: 5, confirm: true });
  assert.ok(calls.some((c) => c.endsWith(' {"start":"21:00","stop":"21:05","days":[]}')));
});
