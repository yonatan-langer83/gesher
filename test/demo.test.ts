import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startDemoServer } from "../src/demo/http.js";
import { demoConfig, demoFetch } from "../src/demo/home.js";
import { buildAll } from "../src/server.js";
import { tmpdir } from "node:os";

type Reply = { content: { text: string }[]; isError?: boolean };

async function visitor(base: string, lang = "en") {
  const client = new Client({ name: "visitor", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`/mcp?lang=${lang}`, base)));
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Reply;
  return { client, call };
}

test("the demo home is a valid configuration in both languages", () => {
  for (const lang of ["en", "he"] as const) assert.doesNotThrow(() => buildAll(demoConfig(lang), { fetch: demoFetch(), dataDir: tmpdir() }));
});

test("web demo: a visitor gets a virtual home that goes through the real tools and safety rules", async () => {
  const server = startDemoServer(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const page = await fetch(base + "/");
    assert.match(await page.text(), /virtual home/i);

    const a = await visitor(base);
    const boiler = async () => JSON.parse((await a.call("gesher_get_status", { device: "Water heater" })).content[0]!.text);
    assert.equal((await boiler()).on, false);
    assert.match((await a.call("gesher_set_power", { device: "boiler", on: true, minutes: 30 })).content[0]!.text, /confirm/i);
    assert.equal((await boiler()).on, false, "nothing happens before confirmation");
    await a.call("gesher_set_power", { device: "boiler", on: true, minutes: 30, confirm: true });
    const on = await boiler();
    assert.equal(on.on, true);
    assert.match(on.time_left, /^00:(29|30):/);
    assert.equal((await a.call("gesher_set_power", { device: "boiler", on: true, minutes: 200, confirm: true })).isError, true, "90-minute limit");

    // schedules: once by default, read back from the (simulated) device
    await a.call("gesher_create_schedule", { device: "boiler", start: "23:59", duration_minutes: 30, confirm: true });
    const list = JSON.parse((await a.call("gesher_list_schedules", { device: "boiler" })).content[0]!.text) as { start_time: string }[];
    assert.ok(list.some((s) => s.start_time === "23:59"));

    // infrared AC: honest state
    assert.equal(JSON.parse((await a.call("gesher_get_status", { device: "living-ac" })).content[0]!.text).state_source, "assumed");

    // a second visitor has their own home
    const b = await visitor(base, "he");
    assert.equal(JSON.parse((await b.call("gesher_get_status", { device: "boiler" })).content[0]!.text).on, false);
    assert.match(JSON.parse((await b.call("gesher_get_status", { device: "boiler" })).content[0]!.text).name, /דוד/);

    // the panel works over HTTP too
    const panel = (await a.client.callTool({ name: "gesher_panel", arguments: {} })) as unknown as { structuredContent: { devices: unknown[] } };
    assert.equal(panel.structuredContent.devices.length, 6);

    // no session, no access
    const raw = await fetch(base + "/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    assert.equal(raw.status, 400);
    await a.client.close();
    await b.client.close();
  } finally {
    server.close();
  }
});
