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
type FakeSchedule = { schedule_id: string; recurring: boolean; days: string[]; start_time: string; end_time: string; duration: string; display: string };

function fakeFetch() {
  const calls: string[] = [];
  /** The fake Switcher's stored schedules, plus switches to simulate a device that ignores changes. */
  const device = {
    schedules: [{ schedule_id: "0", recurring: true, days: ["SUNDAY", "MONDAY"], start_time: "06:00", end_time: "06:45", duration: "0:45:00", display: "x" }] as FakeSchedule[],
    nextId: 1,
    /** The fake Breeze AC, as the bridge serializes it (enum names). */
    ac: { state: "OFF", mode: "COOL", fan_level: "AUTO", temperature: 21.6, target_temperature: 0, swing: "OFF", remote_id: "ELEC7014" } as Record<string, unknown>,
    dropCreates: false,
    ignoreDeletes: false,
  };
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
    if (url.includes("/switcher/get_schedules")) body = device.schedules;
    if (url.includes("/switcher/get_breeze_state")) body = device.ac;
    if (url.includes("/switcher/control_breeze_device")) {
      const req = JSON.parse(String(init?.body)) as Record<string, string | number>;
      if (req.device_state) device.ac.state = String(req.device_state).toUpperCase();
      if (req.thermostat_mode) device.ac.mode = String(req.thermostat_mode).toUpperCase();
      if (req.target_temp) device.ac.target_temperature = Number(req.target_temp);
      body = {};
    }
    if (url.includes("/switcher/create_schedule")) {
      const req = JSON.parse(String(init?.body)) as { start: string; stop: string; days: string[] };
      if (!device.dropCreates) {
        device.schedules.push({
          schedule_id: String(device.nextId++), recurring: req.days.length > 0, days: req.days.map((d) => d.toUpperCase()),
          start_time: req.start, end_time: req.stop, duration: "", display: "",
        });
      }
      body = {};
    }
    if (url.includes("/switcher/delete_schedule")) {
      const id = (JSON.parse(String(init?.body)) as { schedule: string }).schedule;
      if (!device.schedules.some((x) => x.schedule_id === id)) {
        return new Response(JSON.stringify({ error: `schedule ${id} does not exist` }), { status: 404 });
      }
      if (!device.ignoreDeletes) device.schedules = device.schedules.filter((x) => x.schedule_id !== id);
      body = {};
    }
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { impl, calls, device };
}

const config: AppConfig = {
  limits: { boilerMaxMinutes: 60 },
  connectors: {
    shelly: { devices: [{ id: "boiler", name: "Dud shemesh", host: "192.168.1.50", role: "boiler" }] },
    sensibo: { apiKey: "SECRET" },
    solaredge: { apiKey: "SECRET", siteId: "123" },
    switcher: {
      bridgeUrl: "http://192.168.1.10:8000/",
      devices: [
        { id: "dud", name: "Switcher dud", type: "touch", deviceId: "a1b2c3", ip: "192.168.1.60", role: "boiler" },
        { id: "ac", name: "Salon AC", type: "breeze", deviceId: "d4e5f6", ip: "192.168.1.70", key: "0b" },
      ],
    },
  },
};

// Test clock, local time: starts Wednesday 2026-12-02 19:30; a test can move it.
const START = new Date(2026, 11, 2, 19, 30);

async function connect(cfg: AppConfig) {
  const f = fakeFetch();
  const clock = { now: new Date(START) };
  const dataDir = mkdtempSync(join(tmpdir(), "gesher-data-"));
  const server = createServer({ tools: "all", ...cfg }, { fetch: f.impl, now: () => clock.now, dataDir });
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: r.content[0]!.text, isError: r.isError === true };
  };
  return { client, call, calls: f.calls, device: f.device, clock, dataDir };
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

test("all tools are listed with tools: all", async () => {
  const { client } = await connect(config);
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "gesher_create_schedule", "gesher_delete_schedule", "gesher_get_status", "gesher_list_devices", "gesher_list_schedules", "gesher_panel", "gesher_rename", "gesher_set_climate", "gesher_set_power", "sensibo_list_acs", "sensibo_set_ac", "shelly_get_status", "shelly_list_devices",
    "shelly_set_switch", "solaredge_overview", "solaredge_power_now",
    "switcher_ac_get_status", "switcher_ac_set",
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
  const server = createServer({ tools: "all", ...config }, { fetch: failing, dataDir: mkdtempSync(join(tmpdir(), "gesher-data-")) });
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
  assert.match((await call("shelly_get_status", { device: "nope" })).text, /^המכשיר "nope" לא מוכר\. השמות הקרובים ביותר: Dud shemesh\.$/);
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
  assert.equal(r.text, "הקריאה הגיעה בלי שם מכשיר, ולכן שום דבר לא בוצע. בדרך כלל האפליקציה איבדה את הפרטים: אותה קריאה שוב לא תעזור. כדאי לספר למשתמש או לפתוח שיחה חדשה. מכשירים: Dud, Lights.");
  assert.equal(calls.length, 0);
});

test("switcher schedules: list, ask first, repeating only when days are given, midnight wrap, delete", async () => {
  const { call, calls, device } = await connect(config);
  const list = JSON.parse((await call("switcher_list_schedules", {})).text);
  assert.equal(list[0].schedule_id, "0");
  assert.deepEqual(list[0].days, ["SUNDAY", "MONDAY"]);

  const ask = await call("switcher_create_schedule", { device: "dud", start: "06:00", duration_minutes: 45, days: ["Thursday"] });
  assert.match(ask.text, /Confirmation needed/);
  assert.equal(calls.some((c) => c.includes("create_schedule")), false);

  const weekly = JSON.parse((await call("switcher_create_schedule", { device: "dud", start: "06:00", duration_minutes: 45, days: ["Thursday"], confirm: true })).text);
  assert.deepEqual(weekly.repeats, ["Thursday"]);
  assert.equal(weekly.schedule_id, "1"); // the new id, read back from the device

  await call("switcher_create_schedule", { device: "dud", start: "23:30", duration_minutes: 30, days: ["Friday"], confirm: true });
  assert.ok(calls.some((c) => c.endsWith(' {"start":"23:30","stop":"00:00","days":["Friday"]}')));

  const del = JSON.parse((await call("switcher_delete_schedule", { device: "dud", schedule_id: "0", confirm: true })).text);
  assert.equal(del.deleted, "0");
  assert.equal(device.schedules.some((x) => x.schedule_id === "0"), false);
});

test("switcher schedules: one-time by default — later today stays one-time; tomorrow is cleaned up after it ran", async () => {
  const { call, calls, device, clock } = await connect(config);

  // 21:00 is later today (clock: Wed 19:30): a true one-time schedule, default duration 45 → but boiler limit is 60, fine.
  const today = JSON.parse((await call("switcher_create_schedule", { device: "dud", start: "21:00", confirm: true })).text);
  assert.equal(today.one_time, true);
  assert.ok(calls.some((c) => c.endsWith(' {"start":"21:00","stop":"21:45","days":[]}')));

  // 06:00 has passed today: stored as Thursday (tomorrow) and remembered for deletion.
  const tomorrow = JSON.parse((await call("switcher_create_schedule", { device: "dud", start: "06:00", duration_minutes: 30, confirm: true })).text);
  assert.equal(tomorrow.one_time, true);
  assert.match(tomorrow.runs, /tomorrow \(Thursday\) 06:00–06:30/);
  assert.ok(calls.some((c) => c.endsWith(' {"start":"06:00","stop":"06:30","days":["Thursday"]}')));
  const id = tomorrow.schedule_id as string;

  const listed = JSON.parse((await call("switcher_list_schedules", {})).text) as { schedule_id: string; one_time: boolean }[];
  assert.equal(listed.find((x) => x.schedule_id === id)!.one_time, true);
  assert.equal(listed.find((x) => x.schedule_id === "0")!.one_time, false);

  // Before it has run: nothing is deleted.
  clock.now = new Date(2026, 11, 3, 6, 10);
  await call("switcher_get_status", {});
  assert.ok(device.schedules.some((x) => x.schedule_id === id));

  // After it has run (Thu 06:31+): the next Gesher call removes it.
  clock.now = new Date(2026, 11, 3, 6, 45);
  await call("switcher_get_status", {});
  assert.equal(device.schedules.some((x) => x.schedule_id === id), false);
  assert.ok(device.schedules.some((x) => x.schedule_id === "0")); // repeating schedules are never touched
});

test("switcher schedules: device that ignores the change is reported, not claimed as success", async () => {
  const { call, device } = await connect(config);
  device.dropCreates = true;
  const notSaved = await call("switcher_create_schedule", { device: "dud", start: "21:00", duration_minutes: 10, confirm: true });
  assert.equal(notSaved.isError, true);
  assert.match(notSaved.text, /did not confirm the schedule 21:00–21:10/);

  device.ignoreDeletes = true;
  const notDeleted = await call("switcher_delete_schedule", { device: "dud", schedule_id: "0", confirm: true });
  assert.equal(notDeleted.isError, true);
  assert.match(notDeleted.text, /did not confirm deleting schedule 0/);
});

test("switcher: default duration — boiler turns on for 45 minutes unless told otherwise; limit and bad time refused", async () => {
  const { call, calls } = await connect({ ...config, limits: { boilerMaxMinutes: 90 } });
  await call("switcher_set_power", { device: "dud", on: true, confirm: true });
  assert.ok(calls.some((c) => c.startsWith("POST http://192.168.1.10:8000/switcher/turn_on") && c.endsWith(' {"minutes":45}')));

  const tooLong = await call("switcher_create_schedule", { device: "dud", start: "21:00", duration_minutes: 120, confirm: true });
  assert.match(tooLong.text, /Safety limit/);
  const bad = await call("switcher_create_schedule", { device: "dud", start: "6am", confirm: true });
  assert.equal(bad.isError, true);
  assert.equal(calls.some((c) => c.includes("create_schedule")), false);
});

test("switcher one-time cleanup never deletes a reused id: schedule deleted in the app, slot reused by a weekly one", async () => {
  const { call, device, clock } = await connect(config);
  const once = JSON.parse((await call("switcher_create_schedule", { device: "dud", start: "06:00", duration_minutes: 30, confirm: true })).text);
  const id = once.schedule_id as string;

  // The user deletes it in the Switcher app, then creates a weekly 07:00 schedule that gets the same id.
  device.schedules = device.schedules.filter((x) => x.schedule_id !== id);
  device.schedules.push({ schedule_id: id, recurring: true, days: ["THURSDAY", "FRIDAY"], start_time: "07:00", end_time: "07:20", duration: "", display: "" });

  // After the original time has passed, Gesher must leave the user's weekly schedule alone.
  clock.now = new Date(2026, 11, 3, 6, 45);
  await call("switcher_get_status", {});
  assert.ok(device.schedules.some((x) => x.schedule_id === id && x.start_time === "07:00"));

  // And the stale note is gone, so it can never match later.
  const listed = JSON.parse((await call("switcher_list_schedules", {})).text) as { schedule_id: string; one_time: boolean }[];
  assert.equal(listed.find((x) => x.schedule_id === id)!.one_time, false);
});

test("switcher AC (Breeze): status, safe turn-on when the stored target is 0, limits, full change", async () => {
  const { call, calls } = await connect(config);

  const st = JSON.parse((await call("switcher_ac_get_status", {})).text);
  assert.deepEqual(
    { on: st.on, mode: st.mode, room: st.room_temperature_c, target: st.target_temperature_c, remote: st.remote },
    { on: false, mode: "cool", room: 21.6, target: 0, remote: "ELEC7014" },
  );
  assert.equal(st.state_source, "assumed");

  // "Turn on the AC": stored target 0 would become the remote's minimum; Gesher sends 24 instead.
  const on = JSON.parse((await call("switcher_ac_set", { device: "ac", on: true, confirm: true })).text);
  assert.deepEqual(on.sent, { remote_id: "ELEC7014", device_state: "on", target_temp: 24 });
  assert.ok(calls.some((c) => c.startsWith("PATCH http://192.168.1.10:8000/switcher/control_breeze_device?type=breeze&id=d4e5f6")));
  assert.equal(on.on, true);

  const before = calls.length;
  const cold = await call("switcher_ac_set", { device: "ac", target_temperature_c: 10, confirm: true });
  assert.match(cold.text, /Safety limit/);
  assert.equal(calls.slice(before).some((c) => c.includes("control_breeze_device")), false);

  const heat = JSON.parse((await call("switcher_ac_set", { device: "ac", on: true, mode: "heat", target_temperature_c: 22, fan_level: "high", swing: true, confirm: true })).text);
  assert.deepEqual(heat.sent, { remote_id: "ELEC7014", device_state: "on", thermostat_mode: "heat", target_temp: 22, fan_level: "high", thermostat_swing: "on" });
});

test("switcher: with an AC configured, boiler tools still pick the only water heater without a name", async () => {
  const { call } = await connect(config);
  const st = JSON.parse((await call("switcher_get_status", {})).text);
  assert.equal(st.device, "dud");
  const list = JSON.parse((await call("switcher_list_devices", {})).text);
  assert.deepEqual(list.map((d: { id: string; kind: string }) => [d.id, d.kind]), [["dud", "water_heater"], ["ac", "ac"]]);
});

test("infrared ACs: a settings change without explicit on/off is refused, so it can never switch the AC by memory", async () => {
  const { call, calls } = await connect({ ...config, language: "he" });

  // The Breeze remembers "off", but someone turned the AC on with its own remote. "Set it to 22" must not send "off + 22".
  const r = await call("switcher_ac_set", { device: "ac", target_temperature_c: 22, confirm: true });
  assert.equal(r.isError, true);
  assert.match(r.text, /^יש לציין אם המזגן צריך להיות דלוק או כבוי/);
  assert.equal(calls.some((c) => c.includes("control_breeze_device")), false);

  // Explicit off with a new temperature is fine: the AC ends off, with 22 stored for next time.
  const off = JSON.parse((await call("switcher_ac_set", { device: "ac", on: false, target_temperature_c: 22, confirm: true })).text);
  assert.equal(off.sent.device_state, "off");

  // Nothing to change at all.
  const none = await call("switcher_ac_set", { device: "ac", confirm: true });
  assert.match(none.text, /אין מה לשנות/);

  // Sensibo (also infrared) follows the same rule.
  const sensibo = await call("sensibo_set_ac", { id: "ab12", mode: "heat", confirm: true });
  assert.equal(sensibo.isError, true);
  assert.equal(calls.some((c) => c.includes("/acStates")), false);
});

test("every status says where its on/off comes from", async () => {
  const { call } = await connect(config);
  assert.equal(JSON.parse((await call("switcher_get_status", {})).text).state_source, "measured");
  assert.equal(JSON.parse((await call("shelly_get_status", {})).text).state_source, "measured");
  assert.equal(JSON.parse((await call("solaredge_power_now", {})).text).state_source, "measured");
  assert.equal(JSON.parse((await call("sensibo_list_acs", {})).text)[0].state_source, "assumed");
  assert.equal(JSON.parse((await call("switcher_ac_get_status", {})).text).state_source, "assumed");
});

test("device naming: one directory across brands by site and room; tools accept names and aliases", async () => {
  const multi: AppConfig = {
    language: "he",
    connectors: {
      shelly: { devices: [{ id: "tlv-shutters", name: "Shutters", site: "Tel Aviv office", room: "Meeting room 4", host: "192.168.2.20", role: "other" }] },
      switcher: {
        bridgeUrl: "http://192.168.1.10:8000",
        devices: [
          { id: "home-boiler", name: "דוד שמש", site: "Home", room: "Bathroom", type: "touch", deviceId: "a1b2c3", ip: "192.168.1.60", role: "boiler" },
          { id: "haifa-ac", name: "מזגן משרד", aliases: ["office AC", "המזגן במשרד"], site: "Haifa office", room: "My office", type: "breeze", deviceId: "d4e5f6", ip: "192.168.1.70" },
          { id: "tlv-ac", name: "AC meeting room 4", site: "Tel Aviv office", room: "Meeting room 4", type: "breeze", deviceId: "f7a8b9", ip: "192.168.2.71" },
          { id: "home-ac", name: "מזגן סלון", site: "Home", room: "Living room", type: "breeze", deviceId: "c1c2c3", ip: "192.168.1.72" },
        ],
      },
    },
  };
  const { call, calls } = await connect(multi);

  const all = JSON.parse((await call("gesher_list_devices", { detail: true })).text) as { id: string; kind: string; connector: string; site: string }[];
  assert.equal(all.length, 5);
  assert.deepEqual(all.find((d) => d.id === "tlv-shutters"), { id: "tlv-shutters", name: "Shutters", site: "Tel Aviv office", room: "Meeting room 4", kind: "other", connector: "shelly", vendor: "Shelly (Allterco)", can: ["status", "power"] });

  const haifa = JSON.parse((await call("gesher_list_devices", { site: "haifa", kind: "ac", detail: true })).text) as { id: string }[];
  assert.deepEqual(haifa.map((d) => d.id), ["haifa-ac"]);
  // Without detail: one short line per device.
  assert.equal((await call("gesher_list_devices", { site: "haifa" })).text, "- מזגן משרד [haifa-ac] (also: office AC, המזגן במשרד) – Haifa office / My office: status, power, climate");
  const room4 = JSON.parse((await call("gesher_list_devices", { room: "meeting room 4", detail: true })).text) as { id: string }[];
  assert.deepEqual(room4.map((d) => d.id).sort(), ["tlv-ac", "tlv-shutters"]);

  // By alias, in English or Hebrew, case-insensitive.
  await call("switcher_ac_get_status", { device: "Office AC" });
  assert.ok(calls.some((c) => c.includes("get_breeze_state?type=breeze&id=d4e5f6")));
  await call("switcher_ac_get_status", { device: "המזגן במשרד" });

  // An unknown name is reported with the known ids, never guessed.
  const unknown = await call("switcher_ac_get_status", { device: "the AC" });
  assert.equal(unknown.isError, true);
});

test("device names and aliases must be unique within a site, across all brands (checked at startup)", () => {
  const dup: AppConfig = {
    connectors: {
      shelly: { devices: [{ id: "lamp", name: "Office AC", host: "192.168.1.5" }] },
      switcher: { bridgeUrl: "http://x", devices: [{ id: "ac", name: "מזגן", aliases: ["office ac"], type: "breeze", deviceId: "d4e5f6", ip: "192.168.1.70" }] },
    },
  };
  assert.throws(() => createServer(dup, { dataDir: mkdtempSync(join(tmpdir(), "gesher-data-")) }), /"office ac" is used by both "lamp" and "ac"/);
  const sameId: AppConfig = {
    connectors: {
      shelly: { devices: [{ id: "office", name: "A", site: "Home", host: "192.168.1.5" }] },
      switcher: { bridgeUrl: "http://x", devices: [{ id: "office", name: "B", site: "Haifa", type: "touch", deviceId: "d", ip: "192.168.1.6" }] },
    },
  };
  assert.throws(() => createServer(sameId, { dataDir: mkdtempSync(join(tmpdir(), "gesher-data-")) }), /id "office" is used twice/);
});

test("the same name in two places is fine; the place picks it, a bare name asks which place", async () => {
  const cfg: AppConfig = {
    connectors: {
      shelly: {
        devices: [
          { id: "home-office-light", name: "My office", site: "Home", host: "10.0.0.5" },
          { id: "haifa-office-light", name: "My office", site: "Haifa office", host: "10.0.0.6" },
        ],
      },
    },
  };
  const { call } = await connect(cfg);
  const bare = await call("shelly_get_status", { device: "my office" });
  assert.equal(bare.isError, true);
  assert.match(bare.text, /home-office-light \(Home\), haifa-office-light \(Haifa office\)/);
  assert.match(bare.text, /"Home \/ my office"/);
  for (const ref of ["Haifa office / my office", "my office (Haifa office)", "haifa-office-light"]) {
    const r = await call("shelly_get_status", { device: ref });
    assert.equal(r.isError, false, ref);
    assert.equal(JSON.parse(r.text).device, "haifa-office-light", ref);
  }
});

test("findDevice: a name that itself contains a slash still works", async () => {
  const { findDevice } = await import("../src/core/types.js");
  assert.equal(findDevice([{ id: "x", name: "AC 1/2", site: "Home" }, { id: "y", name: "Lamp" }], "AC 1/2").id, "x");
});

test("findDevice still refuses an ambiguous name if one slips through (defence in depth)", async () => {
  const { findDevice } = await import("../src/core/types.js");
  assert.throws(
    () => findDevice([{ id: "a", name: "AC" }, { id: "b", name: "ac" }], "AC"),
    (e: unknown) => (e as { key?: string }).key === "error.device_ambiguous",
  );
});
