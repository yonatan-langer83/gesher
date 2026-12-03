import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { inlineBundle, PANEL_URI, type PanelData } from "../src/panel.js";
import type { AppConfig } from "../src/core/config.js";

/** A small fake home: a Switcher boiler (on, 2101 W), a Breeze AC (off) and a Shelly light. */
function fakeFetch(opts: { shellyDown?: boolean } = {}) {
  const calls: string[] = [];
  const schedules: Record<string, unknown>[] = [
    { schedule_id: "0", recurring: true, days: ["THURSDAY"], start_time: "06:00", end_time: "06:45", duration: "0:45:00", display: "" },
  ];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    calls.push(`${init?.method ?? "GET"} ${u.pathname}${init?.body ? " " + String(init.body) : ""}`);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    switch (u.pathname) {
      case "/switcher/get_state":
        return json({ state: "ON", time_left: "00:40:00", time_on: "00:05:00", auto_shutdown: "01:30:00", power_consumption: 2101, electric_current: 9.6 });
      case "/switcher/get_breeze_state":
        return json({ state: "OFF", mode: "COOL", fan_level: "AUTO", temperature: 21.6, target_temperature: 24, swing: "OFF", remote_id: "ELEC7014" });
      case "/switcher/get_schedules":
        return json(schedules);
      case "/switcher/create_schedule": {
        const b = JSON.parse(String(init!.body)) as { start: string; stop: string; days: string[] };
        schedules.push({ schedule_id: String(schedules.length + 5), recurring: b.days.length > 0, days: b.days.map((x) => x.toUpperCase()), start_time: b.start, end_time: b.stop, duration: "", display: "" });
        return json({});
      }
      case "/switcher/delete_schedule": {
        const id = (JSON.parse(String(init!.body)) as { schedule: string }).schedule;
        const i = schedules.findIndex((x) => x.schedule_id === id);
        if (i < 0) return json({ error: `schedule ${id} does not exist` }, 404);
        schedules.splice(i, 1);
        return json({});
      }
      case "/switcher/turn_off":
      case "/switcher/turn_on":
      case "/switcher/control_breeze_device":
        return json({});
      case "/rpc/Switch.GetStatus":
        if (opts.shellyDown) throw new Error("connect ECONNREFUSED 10.0.0.30:80");
        return json({ output: false, apower: 0, voltage: 230 });
      default:
        return json({ error: "not found" }, 404);
    }
  }) as typeof fetch;
  return { impl, calls };
}

const base: AppConfig = {
  connectors: {
    switcher: {
      bridgeUrl: "http://bridge:8000",
      devices: [
        { id: "boiler", name: "Dud", site: "Home", room: "Bathroom", type: "touch", deviceId: "a", ip: "10.0.0.2", key: "04", role: "boiler" },
        { id: "ac", name: "Salon AC", site: "Home", room: "Living room", type: "breeze", deviceId: "b", ip: "10.0.0.10", key: "0b" },
      ],
    },
    shelly: { devices: [{ id: "light", name: "Office light", site: "Haifa office", room: "Room 3", host: "10.0.0.30", role: "light" }] },
  },
};

async function connect(cfg: AppConfig = base, fetchOpts = {}) {
  const f = fakeFetch(fetchOpts);
  const server = createServer(cfg, { fetch: f.impl, dataDir: mkdtempSync(join(tmpdir(), "gesher-p-")) });
  const client = new Client({ name: "panel-test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const panel = async () => {
    const r = (await client.callTool({ name: "gesher_panel", arguments: {} })) as unknown as { structuredContent: PanelData; content: { text: string }[] };
    return r;
  };
  return { client, panel, calls: f.calls };
}

test("panel tool points to its UI, and the UI resource is served as an MCP App", async () => {
  const { client } = await connect();
  const tool = (await client.listTools()).tools.find((x) => x.name === "gesher_panel")!;
  assert.ok(tool, "gesher_panel listed");
  assert.equal((tool._meta as { ui: { resourceUri: string } }).ui.resourceUri, PANEL_URI);
  const res = await client.readResource({ uri: PANEL_URI });
  const item = res.contents[0] as { mimeType: string; text: string };
  assert.equal(item.mimeType, "text/html;profile=mcp-app");
  assert.match(item.text, /new ExtApps\.App\(/);
  assert.doesNotMatch(item.text, /__EXT_APPS__/);
});

test("panel page script is valid JavaScript after inlining the library", async () => {
  const { client } = await connect();
  const html = ((await client.readResource({ uri: PANEL_URI })).contents[0] as { text: string }).text;
  const script = /<script type="module">([\s\S]*)<\/script>/.exec(html)![1]!;
  const file = join(mkdtempSync(join(tmpdir(), "gesher-js-")), "panel.mjs");
  writeFileSync(file, script);
  const r = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("inlineBundle turns the export list into an object, and refuses an unknown format", () => {
  const out = inlineBundle("var a=1,b=2;export{a as App,b};");
  assert.equal(out.trim(), 'const ExtApps=(()=>{\nvar a=1,b=2;\nreturn {"App":a,"b":b};\n})();');
  assert.deepEqual(new Function(out + "return ExtApps;")(), { App: 1, b: 2 });
  assert.throws(() => inlineBundle("module.exports = {}"), /export list not found/);
});

test("panel shows every device by site and room, with honest state and units", async () => {
  const { panel } = await connect();
  const { structuredContent: p, content } = await panel();
  assert.equal(p.dir, "ltr");
  assert.match(content[0]!.text, /3 devices/);
  assert.deepEqual(p.devices.map((d) => `${d.site}/${d.room}/${d.name}`), ["Haifa office/Room 3/Office light", "Home/Bathroom/Dud", "Home/Living room/Salon AC"]);
  const boiler = p.devices.find((d) => d.id === "boiler")!;
  assert.equal(boiler.on, true);
  assert.equal(boiler.state_source, "measured");
  assert.equal(boiler.details.power_w, 2101);
  assert.equal(boiler.kind, "water_heater");
  assert.deepEqual(boiler.can, ["status", "power", "schedules"]);
  assert.equal(boiler.needs_confirm, true);
  assert.deepEqual(p.devices.find((d) => d.id === "ac")!.can, ["status", "power", "climate"]);
  const ac = p.devices.find((d) => d.id === "ac")!;
  assert.equal(ac.on, false);
  assert.equal(ac.state_source, "assumed");
  assert.equal(ac.details.target_temperature_c, 24);
  assert.equal(p.labels["source.assumed"], "assumed");
});

test("panel in Hebrew: right-to-left with Hebrew labels", async () => {
  const { panel } = await connect({ ...base, language: "he" });
  const { structuredContent: p } = await panel();
  assert.equal(p.dir, "rtl");
  assert.equal(p.labels["turn_on"], "הפעלה");
  assert.equal(p.labels["kind.water_heater"], "דוד מים");
});

test("panel follows the policy: denied status hides the device, denied control hides the buttons", async () => {
  const { panel, client } = await connect({
    ...base,
    policy: { switcher_ac_get_status: "deny", switcher_set_power: "deny", shelly_set_switch: "allow" },
  });
  const { structuredContent: p } = await panel();
  assert.deepEqual(p.devices.map((d) => d.id).sort(), ["boiler", "light"]);
  assert.deepEqual(p.devices.find((d) => d.id === "boiler")!.can, ["status", "schedules"]);
  assert.equal(p.devices.find((d) => d.id === "light")!.needs_confirm, false);
  // and the hidden tool can't be called around the panel either
  assert.ok(!(await client.listTools()).tools.some((x) => x.name === "switcher_set_power"));
});

test("a click goes through the shared tool: confirmation first, then the action", async () => {
  const { client, calls } = await connect();
  const first = (await client.callTool({ name: "gesher_set_power", arguments: { device: "boiler", on: false } })) as { content: { text: string }[] };
  assert.ok(!calls.some((c) => c.includes("turn_off")), "nothing switched before confirmation");
  assert.match(first.content[0]!.text, /confirm/i);
  await client.callTool({ name: "gesher_set_power", arguments: { device: "boiler", on: false, confirm: true } });
  assert.ok(calls.some((c) => c.startsWith("POST /switcher/turn_off")));
});

test("one unreachable device shows its problem; the others still load", async () => {
  const { panel } = await connect(base, { shellyDown: true });
  const { structuredContent: p } = await panel();
  const light = p.devices.find((d) => d.id === "light")!;
  assert.match(light.error!, /No answer from 10\.0\.0\.30/);
  assert.equal(light.on, undefined);
  assert.equal(p.devices.find((d) => d.id === "boiler")!.on, true);
});

test("refreshing the panel often is never blocked by the loop guard", async () => {
  const { panel } = await connect();
  for (let i = 0; i < 5; i++) assert.equal((await panel()).structuredContent.devices.length, 3);
});

test("shared tools: one verb for every brand, forwarded through the vendor tool's rules", async () => {
  const { client, calls } = await connect();
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };

  const st = JSON.parse((await call("gesher_get_status", { device: "Salon AC" })).content[0]!.text);
  assert.equal(st.device, "ac");
  assert.equal(st.site, "Home");
  assert.equal(st.state_source, "assumed");

  // climate needs confirmation like switcher_ac_set does, then sends the full command
  const ask = await call("gesher_set_climate", { device: "ac", on: true, target_temperature_c: 22 });
  assert.match(ask.content[0]!.text, /confirm/i);
  assert.ok(!calls.some((c) => c.includes("control_breeze_device")));
  const done = await call("gesher_set_climate", { device: "ac", on: true, target_temperature_c: 22, confirm: true });
  assert.equal(done.isError, undefined, done.content[0]!.text);
  const patch = calls.find((c) => c.startsWith("PATCH /switcher/control_breeze_device"))!;
  assert.match(patch, /"device_state":"on"/);
  assert.match(patch, /"target_temp":22/);

  // safety limits still apply through the shared tool
  const hot = await call("gesher_set_climate", { device: "ac", on: true, target_temperature_c: 35, confirm: true });
  assert.equal(hot.isError, true);
  assert.match(hot.content[0]!.text, /30/);

  // a light has no climate
  const nope = await call("gesher_set_climate", { device: "light", on: true });
  assert.equal(nope.isError, true);
  assert.match(nope.content[0]!.text, /climate/);
});

test("shared tools respect the policy: a denied vendor tool can't be reached through them", async () => {
  const { client } = await connect({ ...base, policy: { switcher_set_power: "deny" } });
  const r = (await client.callTool({ name: "gesher_set_power", arguments: { device: "boiler", on: true, confirm: true } })) as { content: { text: string }[]; isError?: boolean };
  assert.equal(r.isError, true);
  const list = JSON.parse(((await client.callTool({ name: "gesher_list_devices", arguments: { detail: true } })) as { content: { text: string }[] }).content[0]!.text);
  assert.deepEqual(list.find((d: { id: string }) => d.id === "boiler").can, ["status", "schedules"]);
});

test('"core" tool mode (the default): shared tools replace the covered vendor tools, the rest stay', async () => {
  const { client } = await connect({ ...base, tools: undefined, connectors: { ...base.connectors, solaredge: { apiKey: "K", siteId: "1" } } });
  const names = (await client.listTools()).tools.map((x) => x.name).sort();
  assert.ok(names.includes("gesher_set_power") && names.includes("gesher_create_schedule"));
  for (const covered of ["switcher_set_power", "switcher_get_status", "switcher_ac_set", "shelly_set_switch", "switcher_create_schedule"]) assert.ok(!names.includes(covered), covered);
  assert.ok(!names.includes("switcher_list_devices"), "gesher_list_devices covers each connector's own list");
  assert.ok(names.includes("solaredge_power_now"), "tools no capability covers stay");
});

test("the runner checks input against the tool's schema even when called internally", async () => {
  const { createRunner } = await import("../src/core/runner.js");
  const { z } = await import("zod");
  const runner = createRunner(
    [{ name: "x_set", description: "", risk: "read", input: { level: z.number().int() }, run: async (a) => a }],
    undefined,
    (k, p) => `${k} ${JSON.stringify(p ?? {})}`,
  );
  const bad = await runner.run("x_set", { level: "high" });
  assert.equal(bad.kind, "error");
  assert.match((bad as { text: string }).text, /error\.invalid_input/);
  assert.deepEqual(await runner.run("x_set", { level: 3 }), { kind: "ok", data: { level: 3 } });
});

test("the panel is one click away: a prompt in the client's menu asks for it", async () => {
  const { client } = await connect({ ...base, language: "he" });
  const prompts = (await client.listPrompts()).prompts;
  assert.ok(prompts.some((p) => p.name === "panel"));
  const msg = (await client.getPrompt({ name: "panel" })).messages[0]!;
  assert.match((msg.content as { text: string }).text, /gesher_panel/);
});

test("panel filters: by place, by provider, one device; chips get every place and provider", async () => {
  const { client } = await connect();
  const open = async (args: Record<string, unknown>) =>
    (await client.callTool({ name: "gesher_panel", arguments: args })) as unknown as { structuredContent: PanelData; isError?: boolean; content: { text: string }[] };
  const home = (await open({ site: "home" })).structuredContent;
  assert.deepEqual(home.devices.map((d) => d.id).sort(), ["ac", "boiler"]);
  assert.deepEqual(home.options.sites, ["Haifa office", "Home"]);
  assert.deepEqual(home.options.providers.map((x) => x.id).sort(), ["shelly", "switcher"]);
  assert.deepEqual(home.filter, { site: "home" });
  assert.deepEqual((await open({ provider: "Shelly" })).structuredContent.devices.map((d) => d.id), ["light"]);
  assert.deepEqual((await open({ provider: "switcher", kind: "ac" })).structuredContent.devices.map((d) => d.id), ["ac"]);
  assert.deepEqual((await open({ device: "Dud" })).structuredContent.devices.map((d) => d.id), ["boiler"]);
  const unknown = await open({ device: "garage door" });
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[0]!.text, /garage door/);
});

test("panel with schedules: the device's stored schedules come with it", async () => {
  const { client } = await connect();
  const r = (await client.callTool({ name: "gesher_panel", arguments: { device: "boiler", schedules: true } })) as unknown as { structuredContent: PanelData };
  const boiler = r.structuredContent.devices[0]!;
  assert.equal(boiler.schedules![0]!.start_time, "06:00");
  assert.equal(boiler.schedule_needs_confirm, true);
});

test("shared schedule tools: list, add (once by default) and delete, with confirmation", async () => {
  const { client, calls } = await connect();
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  assert.equal(JSON.parse((await call("gesher_list_schedules", { device: "boiler" })).content[0]!.text).length, 1);

  const ask = await call("gesher_create_schedule", { device: "boiler", start: "21:00", duration_minutes: 30 });
  assert.match(ask.content[0]!.text, /confirm/i);
  assert.ok(!calls.some((c) => c.includes("create_schedule")));
  const made = await call("gesher_create_schedule", { device: "boiler", start: "21:00", duration_minutes: 30, confirm: true });
  assert.equal(made.isError, undefined, made.content[0]!.text);
  assert.ok(calls.some((c) => c.startsWith("POST /switcher/create_schedule") && c.includes('"start":"21:00"') && c.includes('"stop":"21:30"')));

  const del = await call("gesher_delete_schedule", { device: "boiler", schedule_id: "0", confirm: true });
  assert.equal(del.isError, undefined, del.content[0]!.text);
  const left = JSON.parse((await call("gesher_list_schedules", { device: "boiler" })).content[0]!.text) as { schedule_id: string }[];
  assert.ok(!left.some((x) => x.schedule_id === "0"));

  // an AC has no schedules
  const nope = await call("gesher_list_schedules", { device: "ac" });
  assert.equal(nope.isError, true);
});

test("a bridge that doesn't answer gets a clear message, not 'fetch failed'", async () => {
  const down = (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch;
  const server = createServer({ ...base, language: "he" }, { fetch: down, dataDir: mkdtempSync(join(tmpdir(), "gesher-d-")) });
  const client = new Client({ name: "down", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const r = (await client.callTool({ name: "gesher_get_status", arguments: { device: "boiler" } })) as { content: { text: string }[]; isError?: boolean };
  assert.equal(r.isError, true);
  assert.match(r.content[0]!.text, /Docker Desktop/);
  assert.match(r.content[0]!.text, /bridge:8000/);
  assert.doesNotMatch(r.content[0]!.text, /fetch failed/);
  const p = (await client.callTool({ name: "gesher_panel", arguments: {} })) as unknown as { structuredContent: PanelData };
  assert.match(p.structuredContent.devices.find((d) => d.id === "light")!.error!, /אין תשובה מ־10\.0\.0\.30/);
});
