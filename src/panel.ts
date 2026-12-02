import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Translate } from "./core/i18n.js";
import { decide, type PolicyRules } from "./core/policy.js";
import { TranslatedError, type DirectoryEntry, type ToolDef } from "./core/types.js";

/**
 * The Gesher panel: one clean view of every device, as an MCP App (rendered by the AI client
 * in a sandboxed frame). It reads and switches devices ONLY through the normal Gesher tools,
 * so policy, confirmation, limits and the loop guard apply to clicks exactly as to the AI.
 */

export const PANEL_URI = "ui://gesher/panel.html";
const KINDS = ["water_heater", "ac", "switch", "plug", "light"];
const LABELS = [
  "title", "refresh", "on", "off", "unknown", "turn_on", "turn_off", "confirm", "cancel", "minutes",
  "power", "current", "time_left", "room_temp", "target_temp", "mode", "error", "no_devices",
  "other_site", "other_room", "updated", "source.measured", "source.reported", "source.assumed",
  "source_hint.measured", "source_hint.reported", "source_hint.assumed",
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
  /** Present when the user may switch it from the panel; the UI adds on (+ minutes). */
  power?: { tool: string; args: Record<string, unknown>; needs_confirm: boolean };
}

export interface PanelData {
  language: string;
  dir: "rtl" | "ltr";
  labels: Record<string, string>;
  devices: PanelDevice[];
  updated: string;
}

interface PanelDeps {
  tools: ToolDef[];
  directory: DirectoryEntry[];
  policy?: PolicyRules;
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
  const { tools, directory, policy, t, language } = deps;
  const byName = new Map(tools.map((x) => [x.name, x]));
  const allowed = (name: string) => {
    const tool = byName.get(name);
    return tool && decide(tool.name, tool.risk, policy) !== "deny" ? tool : undefined;
  };
  const labels: Record<string, string> = {};
  for (const k of LABELS) labels[k] = t(`panel.${k}`);
  for (const k of KINDS) labels[`kind.${k}`] = t(`panel.kind.${k}`);

  const devices: PanelDevice[] = [];
  for (const d of directory) {
    if (!d.panel) continue;
    const statusTool = allowed(d.panel.status.tool);
    if (!statusTool) continue; // what you can't read, you don't see
    const card: PanelDevice = {
      id: d.id,
      name: d.name ?? d.id,
      ...(d.site !== undefined && { site: d.site }),
      ...(d.room !== undefined && { room: d.room }),
      kind: d.kind,
      connector: d.connector,
      details: {},
    };
    try {
      let s = (await statusTool.run(d.panel.status.args)) as Record<string, unknown> | Record<string, unknown>[];
      if (Array.isArray(s)) s = s.find((x) => x.id === d.panel!.status.pick) ?? {};
      const ac = s.ac as { on?: boolean; mode?: string; targetTemperature?: number } | undefined;
      const on = s.on ?? ac?.on;
      if (typeof on === "boolean") card.on = on;
      if (typeof s.state_source === "string") card.state_source = s.state_source;
      const flat = { ...s, ...(ac && { mode: ac.mode, target_temperature_c: ac.targetTemperature }) };
      for (const [key] of DETAILS) {
        const v = (flat as Record<string, unknown>)[key];
        if ((typeof v === "number" && v !== 0) || (typeof v === "string" && v !== "")) card.details[key] = v;
      }
    } catch (e) {
      card.error = e instanceof TranslatedError ? t(e.key, e.params) : e instanceof Error ? e.message : String(e);
    }
    const powerTool = d.panel.power && allowed(d.panel.power.tool);
    if (d.panel.power && powerTool) {
      card.power = {
        tool: d.panel.power.tool,
        args: d.panel.power.args,
        needs_confirm: decide(powerTool.name, powerTool.risk, policy) === "ask",
      };
    }
    devices.push(card);
  }
  devices.sort((x, y) => `${x.site ?? "~"}|${x.room ?? "~"}|${x.name}`.localeCompare(`${y.site ?? "~"}|${y.room ?? "~"}|${y.name}`, "he"));
  return {
    language,
    dir: language === "he" ? "rtl" : "ltr",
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
  registerAppResource(server, title, PANEL_URI, { description: "Gesher device panel" }, async () => ({
    contents: [{ uri: PANEL_URI, mimeType: RESOURCE_MIME_TYPE, text: panelHtml() }],
  }));
}
