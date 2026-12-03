import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AppConfig } from "../core/config.js";
import type { Translate } from "../core/i18n.js";
import { normalizeName } from "../core/types.js";
import type { FoundSwitcher } from "./switcher-discovery.js";

/**
 * `gesher setup`: find devices, name them, write config.json, connect Claude Desktop.
 * Everything a person reads comes from locales/<lang>/messages.tsv (keys setup.*).
 * Input and output are injected, so the whole flow is tested without a terminal or network.
 */

export interface WizardIO {
  ask(question: string, fallback?: string): Promise<string>;
  say(text: string): void;
}

export interface WizardDeps {
  io: WizardIO;
  /** Translator for a language code. */
  translator: (lang: string) => Translate;
  discover: () => Promise<{ found: FoundSwitcher[]; listening: number[] }>;
  fetch: typeof fetch;
  configPath: string;
  /** Claude Desktop's config file on this computer; null when unknown. */
  claudeConfigPath: string | null;
  /** How Claude Desktop should start Gesher. */
  serverCommand: { command: string; args: string[] };
  discoverySeconds?: number;
  /** The newest published version and this one, when known (no network = undefined). */
  updates?: () => Promise<{ current: string; latest: string; fromSource: boolean } | undefined>;
}

/** Is version a newer than b? (major.minor.patch) */
export function newer(a: string, b: string): boolean {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa.at(i) ?? 0) !== (pb.at(i) ?? 0)) return (pa.at(i) ?? 0) > (pb.at(i) ?? 0);
  return false;
}

/** Terminal commands people paste by mistake while the setup is asking for names. */
export function looksLikeCommand(text: string): boolean {
  const t = text.trim();
  return (
    /^git\s+(pull|clone|status|push|tag|checkout|fetch|log)\b/i.test(t) ||
    /^npm\s+(ci|i|install|run|test|start|publish|login)\b/i.test(t) ||
    /^(npx|pip|winget|docker)\s+\S/i.test(t) ||
    /^node\s+\S+\.(m?js|cjs)\b/i.test(t) ||
    /^cd\s+[~./\\A-Za-z]:?/.test(t) && /[\\/]/.test(t)
  );
}

export const BRIDGE_COMMAND = "docker run -d --restart unless-stopped -p 8000:8000 --name switcher_webapi tomerfi/switcher_webapi:latest";
const YES = new Set(["y", "yes", "כ", "כן"]);
const NO = new Set(["n", "no", "ל", "לא"]);

type Named = { id: string; name?: string; aliases?: string[]; site?: string; room?: string };
type SwitcherSection = { bridgeUrl: string; devices: (Named & { type: string; deviceId: string; ip: string; key?: string; role?: string })[] };
type ShellySection = { devices: (Named & { host: string; role?: string })[] };

export async function runSetup(deps: WizardDeps): Promise<AppConfig> {
  const { io } = deps;
  const en = deps.translator("en");
  const he = deps.translator("he");
  const langAnswer = (await io.ask(`${en("setup.language")} / ${he("setup.language")} [en/he]`, "en")).trim().toLowerCase();
  const lang = langAnswer.startsWith("h") || langAnswer.startsWith("ע") ? "he" : "en";
  const t = deps.translator(lang);
  const yes = async (q: string, def: boolean) => {
    for (;;) {
      const a = (await io.ask(`${q} [${def ? t("setup.yes_default") : t("setup.no_default")}]`, "")).trim().toLowerCase();
      if (a === "") return def;
      if (YES.has(a)) return true;
      if (NO.has(a)) return false;
    }
  };

  io.say(t("setup.welcome"));
  const u = await deps.updates?.().catch(() => undefined);
  if (u && newer(u.latest, u.current)) {
    io.say(t(u.fromSource ? "setup.update_source" : "setup.update_npx", { current: u.current, latest: u.latest }));
  }

  // Existing config: keep everything, add new devices.
  let cfg: AppConfig = { language: lang, connectors: {} };
  if (existsSync(deps.configPath)) {
    cfg = JSON.parse(readFileSync(deps.configPath, "utf8").replace(/^﻿/, "")) as AppConfig;
    cfg.connectors ??= {};
    const count = Object.values(cfg.connectors).reduce((n: number, s) => n + ((s as { devices?: unknown[] }).devices?.length ?? 0), 0);
    io.say(t("setup.config_existing", { path: deps.configPath, count: String(count) }));
  }
  cfg.language = lang;
  const all = (): Named[] => Object.values(cfg.connectors).flatMap((s) => ((s as { devices?: Named[] }).devices ?? []));

  /** Ask until the answer isn't a pasted terminal command (that once named a place "git pull"). */
  const askText = async (question: string, fallback: string): Promise<string> => {
    for (;;) {
      const a = (await io.ask(question, fallback)).trim();
      if (!looksLikeCommand(a)) return a;
      io.say(t("setup.looks_like_command", { text: a }));
    }
  };
  /** Ask name, place, room, other names; names stay unique within a place; confirmed before it is added. */
  const naming = async (suggested: string, id: string): Promise<Named> => {
    const lastSite = all().map((d) => d.site).filter(Boolean).at(-1) ?? t("setup.default_site");
    for (;;) {
      const name = (await askText(t("setup.ask_name"), suggested)) || suggested;
      const site = await askText(t("setup.ask_site"), lastSite);
      const taken = all().some(
        (d) => normalizeName(d.site ?? "") === normalizeName(site) && [d.name, ...(d.aliases ?? [])].some((n) => n && normalizeName(n) === normalizeName(name)),
      );
      if (taken) {
        io.say(t("setup.name_taken", { name, site }));
        continue;
      }
      const room = await askText(t("setup.ask_room"), "");
      const aliases = (await askText(t("setup.ask_aliases"), "")).split(",").map((x) => x.trim()).filter(Boolean);
      const named = { id, name, ...(site && { site }), ...(room && { room }), ...(aliases.length && { aliases }) };
      const where = [site, room].filter(Boolean).join(" / ");
      if (await yes(t("setup.confirm_device", { name, where: where || "-", aliases: aliases.join(", ") || "-" }), true)) return named;
    }
  };

  // Switcher: listen for broadcasts.
  io.say(t("setup.searching_switcher", { seconds: String(deps.discoverySeconds ?? 8) }));
  const { found, listening } = await deps.discover();
  const missed = [20002, 10002, 20003, 10003].filter((p) => !listening.includes(p));
  if (missed.length) io.say(t("setup.ports_busy", { ports: missed.join(", ") }));
  if (found.length === 0) io.say(t("setup.found_none"));
  let addedSwitcher = 0;
  for (const f of found) {
    io.say(t("setup.found", { model: f.model, name: f.name || "?", ip: f.ip }));
    const sw = (cfg.connectors.switcher ??= { bridgeUrl: "http://localhost:8000", devices: [] }) as SwitcherSection;
    sw.devices ??= [];
    const existing = sw.devices.find((d) => d.deviceId === f.deviceId);
    if (existing) {
      if (existing.ip !== f.ip) {
        existing.ip = f.ip; // the router gave it a new address
        io.say(t("setup.ip_updated", { name: existing.name ?? existing.id, ip: f.ip }));
      } else io.say(t("setup.already", { name: existing.name ?? existing.id }));
      continue;
    }
    if (f.type === null) {
      io.say(t("setup.unsupported", { model: f.model }));
      continue;
    }
    if (!(await yes(t("setup.add_device"), true))) continue;
    const named = await naming(f.name || f.model, `switcher-${f.deviceId}`);
    const water = ["touch", "v2esp", "v2qual", "v4", "mini"].includes(f.type);
    sw.devices.push({ ...named, type: f.type, deviceId: f.deviceId, ip: f.ip, key: f.key, ...(water && { role: "boiler" }) });
    addedSwitcher++;
  }

  // The Switcher bridge must answer, or Gesher can't reach those devices.
  const sw = cfg.connectors.switcher as SwitcherSection | undefined;
  if (sw?.devices?.length) {
    io.say(t("setup.bridge_check", { url: sw.bridgeUrl }));
    let ok = false;
    try {
      await deps.fetch(sw.bridgeUrl, { signal: AbortSignal.timeout(3000) });
      ok = true;
    } catch {
      ok = false;
    }
    io.say(ok ? t("setup.bridge_ok") : t("setup.bridge_missing", { command: BRIDGE_COMMAND }));
  }

  // Shelly: by IP address (they don't broadcast).
  for (;;) {
    const ip = (await io.ask(t("setup.shelly_ip"), "")).trim();
    if (!ip) break;
    type Info = { id?: string; model?: string; app?: string; gen?: number };
    const info: Info | null = await deps
      .fetch(`http://${ip}/rpc/Shelly.GetDeviceInfo`, { signal: AbortSignal.timeout(4000) })
      .then((r) => r.json() as Promise<Info>)
      .catch(() => null);
    if (!info || !info.id || (info.gen ?? 0) < 2) {
      io.say(t("setup.shelly_fail", { ip }));
      continue;
    }
    io.say(t("setup.shelly_ok", { model: info.app ?? info.model ?? "Shelly" }));
    const sh = (cfg.connectors.shelly ??= { devices: [] }) as ShellySection;
    if (sh.devices.some((d) => d.host === ip)) {
      io.say(t("setup.already", { name: ip }));
      continue;
    }
    const water = await yes(t("setup.shelly_water"), false);
    const named = await naming(info.app ?? "Shelly", info.id);
    sh.devices.push({ ...named, host: ip, ...(water && { role: "boiler" }) });
  }

  // Save, keeping the previous file.
  mkdirSync(dirname(deps.configPath), { recursive: true });
  if (existsSync(deps.configPath)) writeFileSync(`${deps.configPath}.bak`, readFileSync(deps.configPath));
  writeFileSync(deps.configPath, JSON.stringify(cfg, null, 2) + "\n");
  io.say(t("setup.saved", { count: String(all().length), path: deps.configPath }));

  // Claude Desktop.
  const entry = { ...deps.serverCommand, env: { GESHER_CONFIG: deps.configPath } };
  if (deps.claudeConfigPath && (await yes(t("setup.claude_ask", { path: deps.claudeConfigPath }), true))) {
    const path = deps.claudeConfigPath;
    const current = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, "") || "{}") as { mcpServers?: Record<string, unknown> }) : {};
    current.mcpServers ??= {};
    const replace = !current.mcpServers.gesher || (await yes(t("setup.claude_replace"), true));
    if (replace) {
      if (existsSync(path)) writeFileSync(`${path}.bak`, readFileSync(path));
      current.mcpServers.gesher = entry;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(current, null, 2) + "\n");
      io.say(t("setup.claude_done"));
    }
  } else {
    io.say(t("setup.claude_manual", { json: JSON.stringify({ mcpServers: { gesher: entry } }, null, 2) }));
  }

  const first = all()[0];
  io.say(t("setup.done", { name: first?.name ?? "…" }));
  if (addedSwitcher === 0 && found.length === 0) io.say(t("setup.tip_switcher"));
  return cfg;
}
