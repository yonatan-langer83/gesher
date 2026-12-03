import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { languageInfo, type Translate } from "./core/i18n.js";
import type { Runner } from "./core/runner.js";
import { z } from "zod";
import { DEVICE_KINDS, findDevice, normalizeName, type Capability, type DirectoryEntry } from "./core/types.js";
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
  "site_count", "rename", "rename_place", "save", "name", "place", "room", "aliases", "aliases_hint", "float", "float_hint", "fullscreen", "back_inline", "count_on", "count_off", "count_problem",
  "filter", "all", "no_match", "schedules", "hide_schedules", "no_schedules", "once", "every", "delete",
  "start", "repeat", "repeat_hint", "add_schedule",
  "day.mon", "day.tue", "day.wed", "day.thu", "day.fri", "day.sat", "day.sun",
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
  vendor?: string;
  aliases?: string[];
  /** Adding or deleting a schedule asks for confirmation first. */
  schedule_needs_confirm?: boolean;
  /** Loaded when the panel is opened with `schedules: true`. */
  schedules?: Record<string, unknown>[];
  schedules_error?: string;
}

/** What the panel shows. Empty = everything the user may see. */
export interface PanelFilter {
  site?: string;
  room?: string;
  /** Connector id, e.g. "switcher". */
  provider?: string;
  kind?: string;
  device?: string;
  /** Show the stored schedules of the shown devices. */
  schedules?: boolean;
}

export interface PanelData {
  language: string;
  dir: "rtl" | "ltr";
  week_starts: string;
  labels: Record<string, string>;
  devices: PanelDevice[];
  updated: string;
  filter: PanelFilter;
  /** For the filter chips: every place and provider the user may see. */
  options: { sites: string[]; providers: { id: string; name: string }[] };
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

export async function collectPanel(deps: PanelDeps, filter: PanelFilter = {}): Promise<PanelData> {
  const { directory, runner, t, language } = deps;
  const labels: Record<string, string> = {};
  for (const k of LABELS) labels[k] = t(`panel.${k}`);
  for (const k of DEVICE_KINDS) labels[`kind.${k}`] = t(`panel.kind.${k}`);
  for (const m of AC_MODES) labels[`mode.${m}`] = t(`panel.mode.${m}`);

  const visible = directory.filter((d) => allowedCapabilities(d, runner).includes("status")); // what you can't read, you don't see
  const same = (a: string | undefined, b: string | undefined) => b === undefined || (a !== undefined && normalizeName(a) === normalizeName(b));
  const one = filter.device ? findDevice(visible, filter.device).id : undefined; // throws "ambiguous" / "unknown" in the user's language
  const shown = visible.filter(
    (d) =>
      (one === undefined || d.id === one) &&
      same(d.site, filter.site) &&
      same(d.room, filter.room) &&
      (filter.provider === undefined || d.connector === filter.provider.toLowerCase() || same(d.vendor, filter.provider)) &&
      (filter.kind === undefined || d.kind === filter.kind),
  );
  const options = {
    sites: [...new Set(visible.map((d) => d.site).filter((x): x is string => x !== undefined))].sort((a, b) => a.localeCompare(b, "he")),
    providers: [...new Map(visible.map((d) => [d.connector, d.vendor ?? d.connector])).entries()].map(([id, name]) => ({ id, name })),
  };

  const devices: PanelDevice[] = [];
  for (const d of shown) {
    const can = allowedCapabilities(d, runner);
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
      ...(d.vendor !== undefined && { vendor: d.vendor }),
      ...(d.aliases?.length && { aliases: d.aliases }),
    };
    if (can.includes("schedules")) {
      card.schedule_needs_confirm = runner.decision(d.capabilities!.schedules!.create.tool) === "ask";
    }
    if (filter.schedules && can.includes("schedules")) {
      const list = d.capabilities!.schedules!;
      const o = await runner.run(list.tool, list.args, { loopGuard: false });
      if (o.kind === "ok" && Array.isArray(o.data)) card.schedules = o.data as Record<string, unknown>[];
      else card.schedules_error = o.kind === "ok" ? "?" : o.text;
    }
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
        // Nothing to show: zero values and an empty countdown ("00:00:00" when the device is off).
        if ((typeof v === "number" && v !== 0) || (typeof v === "string" && v !== "" && !/^0?0:00:00$/.test(v))) card.details[key] = v;
      }
    } else card.error = o.text;
    devices.push(card);
  }
  devices.sort((x, y) => `${x.site ?? "~"}|${x.room ?? "~"}|${x.name}`.localeCompare(`${y.site ?? "~"}|${y.room ?? "~"}|${y.name}`, "he"));
  return {
    language,
    dir: languageInfo(language).dir,
    week_starts: languageInfo(language).week_starts,
    labels,
    devices,
    updated: (deps.now ?? (() => new Date()))().toISOString(),
    filter,
    options,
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
        "Open the Gesher panel: a visual overview of devices by site and room, with live state, " +
        "where the state comes from (measured / reported / assumed), on/off buttons and schedules. " +
        "Use it when the user asks to see or open their devices, home or office. Every filter is optional: " +
        "'panel for the Haifa office' → site; 'only Switcher' → provider; 'the boiler's schedules' → device + schedules: true.",
      inputSchema: {
        site: z.string().optional().describe("Only this place"),
        room: z.string().optional().describe("Only this room"),
        provider: z.string().optional().describe("Only this provider (connector id or name, e.g. switcher)"),
        kind: z.string().optional().describe("Only this kind (water_heater, ac, switch, light…)"),
        device: z.string().optional().describe("Only this device (id, name, alias or 'site / name')"),
        schedules: z.boolean().optional().describe("Also show the stored schedules"),
      },
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: PANEL_URI } },
    },
    async (args: PanelFilter) => {
      const filter = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined && v !== "")) as PanelFilter;
      let data: PanelData;
      try {
        data = await collectPanel(deps, filter);
      } catch (e) {
        return { content: [{ type: "text" as const, text: deps.runner.explain(e) }], isError: true };
      }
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
