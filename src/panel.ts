import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { languageInfo, type Translate } from "./core/i18n.js";
import type { Runner } from "./core/runner.js";
import { DEVICE_KINDS, type Capability, type DirectoryEntry } from "./core/types.js";
import { allowedCapabilities, readStatus } from "./shared-tools.js";

/**
 * The Gesher panel: one clean view of every device, as an MCP App (rendered by the AI client
 * in a sandboxed frame). It reads and switches devices ONLY through the shared Gesher tools
 * (gesher_set_power …), so policy, confirmation, limits and the loop guard apply to clicks
 * exactly as to the AI.
 */

export const PANEL_URI = "ui://gesher/panel.html";

const AC_MODES = ["cool", "heat", "fan", "dry", "auto"];
const LABELS = [
  "title", "refresh", "on", "off", "unknown", "turn_on", "turn_off", "confirm", "cancel", "minutes",
  "power", "current", "time_left", "room_temp", "target_temp", "mode", "error", "no_devices",
  "other_site", "other_room", "updated", "source.measured", "source.reported", "source.assumed",
  "source_hint.measured", "source_hint.reported", "source_hint.assumed",
  "float", "float_hint", "fullscreen", "back_inline", "count_on", "count_off", "count_problem",
];

export interface PanelDevice {
  id: string;
  name: string;
  site?: string;
  room?: string;
  kind: string;
  connector: string;
  on?: boolean;
  state_source?: string;
  details: Record<string, string | number>;
  error?: string;
  /** Shared tools this user may use on it (power → gesher_set_power, …). */
  can: Capability[];
  /** Switching asks for confirmation first (policy "ask"). */
  needs_confirm: boolean;
}

export interface PanelData {
  language: string;
  dir: "rtl" | "ltr";
  labels: Record<string, string>;
  devices: PanelDevice[];
  updated: string;
}

interface PanelDeps {
  directory: DirectoryEntry[];
  runner: Runner;
  t: Translate;
  language: string;
  now?: () => Date;
}

/** Numbers worth showing on a card, in a fixed order. Values come straight from the status tools. */
const DETAILS: [string, string][] = [
  ["power_w", "power"],
  ["current_a", "current"],
  ["time_left", "time_left"],
  ["room_temperature_c", "room_temp"],
  ["target_temperature_c", "target_temp"],
  ["mode", "mode"],
];

export async function collectPanel(deps: PanelDeps): Promise<PanelData> {
  const { directory, runner, t, language } = deps;
  const labels: Record<string, string> = {};
  for (const k of LABELS) labels[k] = t(`panel.${k}`);
  for (const k of DEVICE_KINDS) labels[`kind.${k}`] = t(`panel.kind.${k}`);
  for (const m of AC_MODES) labels[`mode.${m}`] = t(`panel.mode.${m}`);

  const devices: PanelDevice[] = [];
  for (const d of directory) {
    const can = allowedCapabilities(d, runner);
    if (!can.includes("status")) continue; // what you can't read, you don't see
    const power = d.capabilities?.power;
    const card: PanelDevice = {
      id: d.id,
      name: d.name ?? d.id,
      ...(d.site !== undefined && { site: d.site }),
      ...(d.room !== undefined && { room: d.room }),
      kind: d.kind,
      connector: d.connector,
      details: {},
      can,
      needs_confirm: power !== undefined && runner.decision(power.tool) === "ask",
    };
    const o = await readStatus(d, runner, { loopGuard: false }); // refreshing is never a loop
    if (o.kind === "ok") {
      const s = o.data as Record<string, unknown>;
      const ac = s.ac as { on?: boolean; mode?: string; targetTemperature?: number } | undefined;
      const on = s.on ?? ac?.on;
      if (typeof on === "boolean") card.on = on;
      if (typeof s.state_source === "string") card.state_source = s.state_source;
      const flat: Record<string, unknown> = { ...s, ...(ac && { mode: ac.mode, target_temperature_c: ac.targetTemperature }) };
      for (const [key] of DETAILS) {
        const v = flat[key];
        if ((typeof v === "number" && v !== 0) || (typeof v === "string" && v !== "")) card.details[key] = v;
      }
    } else card.error = o.text;
    devices.push(card);
  }
  devices.sort((x, y) => `${x.site ?? "~"}|${x.room ?? "~"}|${x.name}`.localeCompare(`${y.site ?? "~"}|${y.room ?? "~"}|${y.name}`, "he"));
  return {
    language,
    dir: languageInfo(language).dir,
    labels,
    devices,
    updated: (deps.now ?? (() => new Date()))().toISOString(),
  };
}

/**
 * The panel page with the MCP Apps client library inlined, so it needs no network access
 * (hosts run apps in a sandbox with a strict content policy).
 */
export function panelHtml(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // dist/src/panel.js -> repo root; src/panel.ts (ts-node) -> repo root
  const root = [join(here, "..", ".."), join(here, "..")].find((r) => {
    try {
      readFileSync(join(r, "ui", "panel.html"));
      return true;
    } catch {
      return false;
    }
  });
  if (!root) throw new Error("ui/panel.html not found");
  const page = readFileSync(join(root, "ui", "panel.html"), "utf8");
  const bundlePath = createRequire(import.meta.url).resolve("@modelcontextprotocol/ext-apps/app-with-deps");
  return page.replace("/*__EXT_APPS__*/", () => inlineBundle(readFileSync(bundlePath, "utf8")));
}

/** Turn the library's final `export{a as B,…}` into `const ExtApps={B:a,…}`, scoped, so it runs inside one inline script. */
export function inlineBundle(code: string): string {
  const m = /export\s*\{([^}]*)\};?\s*$/.exec(code);
  if (!m) throw new Error("MCP Apps bundle: export list not found (library format changed?)");
  const entries = m[1]!
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean)
    .map((e) => {
      const [local, exported] = e.split(/\s+as\s+/);
      return `${JSON.stringify(exported ?? local)}:${local}`;
    });
  // Wrapped in a function so the library's short internal names can't clash with the page's own.
  return `const ExtApps=(()=>{\n${code.slice(0, m.index)}\nreturn {${entries.join(",")}};\n})();\n`;
}

export function registerPanel(server: McpServer, deps: PanelDeps): void {
  const title = deps.t("tool.gesher_panel.title");
  registerAppTool(
    server,
    "gesher_panel",
    {
      title,
      description:
        "Open the Gesher panel: a visual overview of all devices by site and room, with live state, " +
        "where the state comes from (measured / reported / assumed), and on/off buttons. " +
        "Use it when the user asks to see or open their devices, home or office.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: PANEL_URI } },
    },
    async () => {
      const data = await collectPanel(deps);
      return {
        content: [{ type: "text", text: deps.t("panel.summary", { count: String(data.devices.length) }) }],
        structuredContent: data as unknown as Record<string, unknown>,
      };
    },
  );
  // A ready-made request in the client's prompt menu (e.g. "/" in Claude), so opening the panel is one click.
  server.registerPrompt(
    "panel",
    { title, description: deps.t("prompt.panel.description") },
    () => ({ messages: [{ role: "user", content: { type: "text", text: deps.t("prompt.panel.text") } }] }),
  );
  registerAppResource(server, title, PANEL_URI, { description: "Gesher device panel" }, async () => ({
    contents: [{ uri: PANEL_URI, mimeType: RESOURCE_MIME_TYPE, text: panelHtml() }],
  }));
}
