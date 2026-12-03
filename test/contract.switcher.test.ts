import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { redact } from "../src/core/http.js";
import type { AppConfig } from "../src/core/config.js";

/**
 * Contract tests: Gesher against the answers the Switcher bridge really gives.
 * Fixtures live in providers/switcher/fixtures and are described in providers/switcher/knowledge.md.
 * If the bridge changes its answers, re-capture them (npm run capture:switcher) and these tests
 * show exactly what changed, before users notice.
 */

type Fixture = { _source: string; request: { method: string; path: string }; status: number; response: unknown };
const DIR = join(process.cwd(), "providers", "switcher", "fixtures");
const load = (name: string) => JSON.parse(readFileSync(join(DIR, name), "utf8")) as Fixture;

/** The fields Gesher relies on, per endpoint. Changing these is a breaking provider change. */
const CONTRACT: Record<string, string[]> = {
  "get_state.touch.on.json": ["auto_shutdown", "electric_current", "power_consumption", "state", "time_left", "time_on"],
  "get_breeze_state.off.json": ["fan_level", "mode", "remote_id", "state", "swing", "target_temperature", "temperature"],
};

test("every fixture says where it comes from (REAL or DERIVED)", () => {
  for (const f of readdirSync(DIR).filter((x) => x.endsWith(".json"))) {
    assert.match(load(f)._source, /^(REAL|DERIVED)/, f);
  }
});

test("contract: the bridge still returns the fields Gesher relies on", () => {
  for (const [name, keys] of Object.entries(CONTRACT)) {
    assert.deepEqual(Object.keys(load(name).response as object).sort(), keys, name);
  }
  const sched = (load("get_schedules.one.json").response as Record<string, unknown>[])[0]!;
  for (const k of ["schedule_id", "start_time", "end_time", "days", "recurring"]) assert.ok(k in sched, k);
});

/** Serve fixtures by path, like the real bridge. */
function bridge(overrides: Record<string, string> = {}) {
  const calls: string[] = [];
  const byPath: Record<string, string> = {
    "/switcher/get_state": "get_state.touch.on.json",
    "/switcher/get_schedules": "get_schedules.one.json",
    "/switcher/create_schedule": "create_schedule.json",
    "/switcher/delete_schedule": "delete_schedule.missing.json",
    "/switcher/turn_on": "turn_on.json",
    "/switcher/get_breeze_state": "get_breeze_state.off.json",
    "/switcher/control_breeze_device": "control_breeze_device.json",
    ...overrides,
  };
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    calls.push(`${init?.method ?? "GET"} ${u.pathname}`);
    const f = load(byPath[u.pathname]!);
    return new Response(JSON.stringify(f.response), { status: f.status });
  }) as typeof fetch;
  return { impl, calls };
}

const config: AppConfig = {
  connectors: {
    switcher: {
      bridgeUrl: "http://bridge:8000",
      devices: [
        { id: "boiler", name: "דוד שמש", type: "touch", deviceId: "8780e6", ip: "10.0.0.2", key: "04", role: "boiler" },
        { id: "ac", name: "מזגן", type: "breeze", deviceId: "f843b7", ip: "10.0.0.10", key: "0b" },
      ],
    },
  },
};

async function connect(overrides?: Record<string, string>) {
  const b = bridge(overrides);
  const server = createServer({ tools: "all", ...config }, { fetch: b.impl, dataDir: mkdtempSync(join(tmpdir(), "gesher-c-")) });
  const client = new Client({ name: "contract", version: "0" });
  const [x, y] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(x), client.connect(y)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: r.content[0]!.text, isError: r.isError === true };
  };
  return { call, calls: b.calls };
}

test("real get_state answer → Gesher status", async () => {
  const { call } = await connect();
  assert.deepEqual(JSON.parse((await call("switcher_get_status", {})).text), {
    device: "boiler", name: "דוד שמש", on: true, state_source: "measured",
    power_w: 2101, current_a: 9.6, time_left: "01:26:29", auto_shutdown: "01:30:00",
  });
});

test("real schedule list → Gesher list (display text dropped, days kept as sent)", async () => {
  const { call } = await connect();
  const [s] = JSON.parse((await call("switcher_list_schedules", {})).text);
  assert.deepEqual(s, { schedule_id: "0", start_time: "06:00", end_time: "06:45", duration: "0:45:00", days: ["THURSDAY"], recurring: true, one_time: false });
});

test("Breeze state answer → Gesher AC status", async () => {
  const { call } = await connect();
  const st = JSON.parse((await call("switcher_ac_get_status", {})).text);
  assert.deepEqual(st, {
    device: "ac", name: "מזגן", on: false, state_source: "assumed", mode: "cool",
    room_temperature_c: 21.6, target_temperature_c: 0, fan_level: "auto", swing: false, remote: "ELEC7014",
  });
});

test("bridge 404 on delete: readable error, login key never shown", async () => {
  const { call } = await connect({ "/switcher/get_schedules": "get_schedules.empty.json" });
  const r = await call("switcher_delete_schedule", { device: "דוד שמש", schedule_id: "0", confirm: true });
  assert.equal(r.isError, true);
  assert.match(r.text, /schedule 0 does not exist/);
  assert.doesNotMatch(r.text, /key=04/);
  assert.match(r.text, /key=\*\*\*/);
});

test("redact hides every credential-like query parameter", () => {
  assert.equal(
    redact("http://h/x?type=touch&id=8780e6&key=04&api_key=A&apiKey=B&token=C&auth_key=D&password=E"),
    "http://h/x?type=touch&id=8780e6&key=***&api_key=***&apiKey=***&token=***&auth_key=***&password=***",
  );
});
