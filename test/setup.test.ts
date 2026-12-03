import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createTranslator } from "../src/core/i18n.js";
import { buildAll } from "../src/server.js";
import { parseSwitcherBroadcast } from "../src/setup/switcher-discovery.js";
import { runSetup, type WizardDeps } from "../src/setup/wizard.js";
import { claudeDesktopConfigPath } from "../src/setup/run.js";
import { defaultConfigPath } from "../src/core/config.js";

/** A Switcher status broadcast built from aioswitcher's offsets. */
function broadcast(opts: { len?: number; model: string; id: string; key: string; name: string }): Buffer {
  const b = Buffer.alloc(opts.len ?? 165);
  b.writeUInt16BE(0xfef0, 0);
  Buffer.from(opts.id, "hex").copy(b, 18);
  Buffer.from(opts.key, "hex").copy(b, 40);
  Buffer.from(opts.name, "utf8").copy(b, 42);
  Buffer.from(opts.model, "hex").copy(b, 74);
  return b;
}

test("discovery reads model, id, key and name from a broadcast; ignores anything else", () => {
  assert.deepEqual(parseSwitcherBroadcast(broadcast({ model: "030b", id: "8780e6", key: "04", name: "Boiler" }), "10.0.0.2"), {
    type: "touch", model: "Switcher Touch", name: "Boiler", deviceId: "8780e6", key: "04", ip: "10.0.0.2",
  });
  const breeze = parseSwitcherBroadcast(broadcast({ len: 168, model: "0e01", id: "f843b7", key: "0b", name: "מזגן" }), "10.0.0.10")!;
  assert.equal(breeze.type, "breeze");
  assert.equal(breeze.name, "מזגן");
  assert.equal(parseSwitcherBroadcast(broadcast({ len: 171, model: "031f", id: "aaaaaa", key: "00", name: "H" }), "1")!.type, null, "Heater: found, not supported yet");
  assert.equal(parseSwitcherBroadcast(Buffer.from("hello"), "1"), null);
  assert.equal(parseSwitcherBroadcast(Buffer.alloc(100), "1"), null);
});

function scripted(answers: string[]) {
  const said: string[] = [];
  const asked: string[] = [];
  return {
    said,
    asked,
    io: {
      ask: async (q: string, fallback?: string) => {
        asked.push(q);
        const a = answers.shift();
        if (a === undefined) throw new Error(`no scripted answer for: ${q}`);
        return a === "" && fallback !== undefined ? fallback : a;
      },
      say: (s: string) => void said.push(s),
    },
  };
}

function deps(dir: string, answers: string[], over: Partial<WizardDeps> = {}) {
  const s = scripted(answers);
  const d: WizardDeps = {
    io: s.io,
    translator: (l) => createTranslator(l),
    discover: async () => ({
      found: [
        { type: "touch", model: "Switcher Touch", name: "Boiler", deviceId: "8780e6", key: "04", ip: "10.0.0.2" },
        { type: null, model: "Switcher Heater", name: "H", deviceId: "aaaaaa", key: "00", ip: "10.0.0.3" },
      ],
      listening: [20002, 10002, 20003, 10003],
    }),
    fetch: (async (u: string | URL) => {
      if (String(u).includes("/rpc/Shelly.GetDeviceInfo")) return new Response(JSON.stringify({ id: "shellyplus1pm-a1", app: "Plus1PM", gen: 2 }));
      if (String(u).startsWith("http://localhost:8000")) return new Response("{}");
      throw new TypeError("fetch failed");
    }) as typeof fetch,
    configPath: join(dir, "gesher", "config.json"),
    claudeConfigPath: join(dir, "Claude", "claude_desktop_config.json"),
    serverCommand: { command: "npx", args: ["-y", "gesher"] },
    ...over,
  };
  return { d, ...s };
}

test("setup in Hebrew: finds the Switcher, adds a Shelly by IP, writes a valid config and connects Claude Desktop", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gesher-s-"));
  mkdirp(join(dir, "Claude"));
  writeFileSync(join(dir, "Claude", "claude_desktop_config.json"), JSON.stringify({ mcpServers: { other: { command: "x" } }, theme: "dark" }));
  const { d, said } = deps(dir, [
    "he",
    "", // add the Touch? yes
    "דוד שמש", "", "אמבטיה", "דוד, boiler", "", // name, place (default בית), room, aliases, confirm
    "10.0.0.30", // Shelly IP
    "", // water heater? no (default)
    "תאורת סלון", "", "סלון", "", "", // name, place, room, aliases, confirm
    "", // next Shelly: skip
    "", // connect Claude? yes
  ]);
  const cfg = await runSetup(d);
  assert.ok(said.some((x) => x.includes("Switcher Heater")), "unsupported model is named");
  const saved = JSON.parse(readFileSync(d.configPath, "utf8"));
  assert.equal(saved.language, "he");
  assert.deepEqual(saved.connectors.switcher.devices[0], {
    id: "switcher-8780e6", name: "דוד שמש", site: "בית", room: "אמבטיה", aliases: ["דוד", "boiler"],
    type: "touch", deviceId: "8780e6", ip: "10.0.0.2", key: "04", role: "boiler",
  });
  assert.equal(saved.connectors.shelly.devices[0].host, "10.0.0.30");
  assert.equal(saved.connectors.shelly.devices[0].site, "בית");
  // what the wizard wrote is a config Gesher starts with
  assert.doesNotThrow(() => buildAll(cfg, { dataDir: dir }));
  const claude = JSON.parse(readFileSync(d.claudeConfigPath!, "utf8"));
  assert.deepEqual(claude.mcpServers.gesher, { command: "npx", args: ["-y", "gesher"], env: { GESHER_CONFIG: d.configPath } });
  assert.equal(claude.mcpServers.other.command, "x", "other servers stay");
  assert.equal(claude.theme, "dark", "other settings stay");
  assert.ok(existsSync(`${d.claudeConfigPath}.bak`));
});

test("setup again: existing devices stay, a new address is updated, duplicate names in a place are refused", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gesher-s-"));
  const path = join(dir, "gesher", "config.json");
  mkdirp(join(dir, "gesher"));
  writeFileSync(path, JSON.stringify({ language: "en", connectors: {
    switcher: { bridgeUrl: "http://localhost:8000", devices: [{ id: "boiler", name: "Boiler", site: "Home", type: "touch", deviceId: "8780e6", ip: "10.0.0.99", key: "04" }] },
  } }));
  const { d, said } = deps(dir, [
    "en",
    "10.0.0.30", "", // Shelly, not a water heater
    "Boiler", "Home", // taken in Home → asked again
    "Boiler", "Office", "", "", "", // fine in Office, confirmed
    "", // no more Shelly
    "n", // don't touch Claude Desktop
  ], { configPath: path });
  await runSetup(d);
  const saved = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(saved.connectors.switcher.devices.length, 1);
  assert.equal(saved.connectors.switcher.devices[0].ip, "10.0.0.2", "address updated from the broadcast");
  assert.ok(said.some((x) => x.includes('"Boiler" is already used in "Home"')));
  assert.equal(saved.connectors.shelly.devices[0].site, "Office");
  assert.ok(existsSync(`${path}.bak`));
  assert.ok(said.some((x) => x.includes('"gesher"')), "manual Claude Desktop snippet shown");
});

test("setup tells how to start the bridge when it doesn't answer", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gesher-s-"));
  const { d, said } = deps(dir, ["en", "", "Boiler", "", "", "", "", "", "n"], {
    fetch: (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch,
  });
  await runSetup(d);
  assert.ok(said.some((x) => x.includes("docker run -d --restart unless-stopped -p 127.0.0.1:8000:8000")));
});

test("config and Claude Desktop locations per system", () => {
  assert.equal(claudeDesktopConfigPath("win32", { APPDATA: "C:\\Users\\y\\AppData\\Roaming" }, "C:\\Users\\y")!.replace(/\\/g, "/"), "C:/Users/y/AppData/Roaming/Claude/claude_desktop_config.json");
  assert.equal(claudeDesktopConfigPath("darwin", {}, "/Users/y"), join("/Users/y", "Library", "Application Support", "Claude", "claude_desktop_config.json"));
  assert.equal(defaultConfigPath({ GESHER_CONFIG: "/x/c.json" }, "/nowhere", "/home/y"), "/x/c.json");
  assert.equal(defaultConfigPath({}, "/nowhere", "/home/y"), join("/home/y", ".gesher", "config.json"));
});

function mkdirp(p: string) {
  mkdirSync(p, { recursive: true });
}

test("setup refuses pasted terminal commands as names, confirms the device, and mentions a newer version", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gesher-s-"));
  const { d, said } = deps(dir, [
    "en",
    "", // add the Touch
    "", "git pull", "Home", "npm ci", "Bathroom", "npm run build", "", // name (default), two pasted commands refused
    "", // confirm
    "", // no Shelly
    "n",
  ], { updates: async () => ({ current: "0.5.1", latest: "0.5.2", fromSource: false }) });
  const cfg = await runSetup(d);
  const dev = (cfg.connectors.switcher as { devices: { name: string; site: string; room: string; aliases?: string[] }[] }).devices[0]!;
  assert.deepEqual([dev.name, dev.site, dev.room, dev.aliases], ["Boiler", "Home", "Bathroom", undefined]);
  assert.equal(said.filter((x) => x.includes("looks like a terminal command")).length, 3);
  assert.ok(said.some((x) => x.includes("0.5.1 → 0.5.2") && x.includes("npx gesher@latest setup")));
});

test("versions compare by number, not as text", async () => {
  const { newer, looksLikeCommand } = await import("../src/setup/wizard.js");
  assert.equal(newer("0.5.10", "0.5.9"), true);
  assert.equal(newer("0.5.2", "0.5.2"), false);
  assert.equal(newer("0.4.9", "0.5.0"), false);
  assert.equal(looksLikeCommand("git pull"), true);
  assert.equal(looksLikeCommand("Gitit's room"), false);
  assert.equal(looksLikeCommand("Node room"), false);
});
