import { homedir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CONNECTORS } from "./connectors/index.js";
import { resolveLimits, type AppConfig } from "./core/config.js";
import { createTranslator, SOURCE_LANG, type Translate } from "./core/i18n.js";
import { decide } from "./core/policy.js";
import { renameTools } from "./core/rename.js";
import { createRunner, toReply } from "./core/runner.js";
import { registerPanel } from "./panel.js";
import { coveredTools, registerSharedTools } from "./shared-tools.js";
import {
  CAPABILITIES,
  normalizeName,
  type ConnectorContext,
  type DirectoryEntry,
  type ToolDef,
} from "./core/types.js";

export const VERSION = "0.4.1";


/** Language from config, then GESHER_LANG, then English. */
export function resolveLanguage(cfg: AppConfig): string {
  return cfg.language ?? process.env.GESHER_LANG ?? SOURCE_LANG;
}

export interface ServerOptions {
  fetch?: typeof fetch;
  now?: () => Date;
  dataDir?: string;
  /** Background work (timers, startup cleanup). On in the real server, off in tests. */
  background?: boolean;
  /** config.json to save renames to. Without it, renames last until restart. */
  configPath?: string;
}

export function buildTools(cfg: AppConfig, opts: ServerOptions = {}, t: Translate = createTranslator()): ToolDef[] {
  return buildAll(cfg, opts, t).tools;
}

/** All tools plus the shared device directory. */
export function buildAll(
  cfg: AppConfig,
  opts: ServerOptions = {},
  t: Translate = createTranslator(),
): { tools: ToolDef[]; directory: DirectoryEntry[] } {
  const ctx: ConnectorContext = {
    limits: resolveLimits(cfg),
    fetch: opts.fetch ?? fetch,
    t,
    now: opts.now ?? (() => new Date()),
    dataDir: opts.dataDir ?? cfg.dataDir ?? process.env.GESHER_DATA_DIR ?? join(homedir(), ".gesher"),
    background: opts.background ?? false,
  };
  const tools: ToolDef[] = [];
  const directory: DirectoryEntry[] = [];
  for (const [id, section] of Object.entries(cfg.connectors)) {
    const factory = CONNECTORS[id];
    if (!factory) throw new Error(`Unknown connector "${id}". Available: ${Object.keys(CONNECTORS).join(", ")}`);
    const connector = factory(section, ctx);
    tools.push(...connector.tools());
    directory.push(...(connector.devices?.() ?? []).map((d) => ({ vendor: connector.vendor, ...d })));
  }
  assertUniqueNames(directory);
  tools.push(...renameTools(cfg, directory, assertUniqueNames, opts.configPath));
  const risks = new Map(tools.map((x) => [x.name, x.risk]));
  const allowed = (tool: string) => risks.has(tool) && decide(tool, risks.get(tool)!, cfg.policy) !== "deny";
  return { tools: [directoryTool(directory, allowed), ...tools], directory };
}

/**
 * Ids are unique across all devices of a user. Names and aliases are unique within a place
 * (site): "my office" may exist at Home and in the Haifa office, and "Haifa office / my office"
 * picks one. Checked at startup: a duplicate is a configuration error, never guessed at runtime.
 */
export function assertUniqueNames(directory: DirectoryEntry[]): void {
  const ids = new Map<string, string>();
  const labels = new Map<string, string>();
  const problems: string[] = [];
  for (const d of directory) {
    const id = normalizeName(d.id);
    if (ids.has(id)) problems.push(`id "${d.id}" is used twice`);
    ids.set(id, d.id);
    const site = normalizeName(d.site ?? "");
    for (const label of new Set([d.id, d.name, ...(d.aliases ?? [])].map(normalizeName))) {
      const key = `${site}\u0000${label}`;
      const owner = labels.get(key);
      if (owner !== undefined && owner !== d.id) {
        problems.push(`"${label}" is used by both "${owner}" and "${d.id}"${d.site ? ` in "${d.site}"` : ""}`);
      } else labels.set(key, d.id);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      "Device ids must be unique, and names and aliases unique within each site. Fix config.json: " + problems.join("; "),
    );
  }
}

/**
 * One list of every configured device, across all brands, with site, room and aliases.
 * The AI uses it to resolve requests like "the AC in my office in Haifa".
 */
function directoryTool(directory: DirectoryEntry[], allowed: (tool: string) => boolean): ToolDef {
  return {
    name: "gesher_list_devices",
    description:
      "List ALL configured devices across all brands, grouped by site and room, with names and aliases. " +
      "Use it first to resolve requests like 'the AC in my office in Haifa' or 'the shutters in meeting room 4 in Tel Aviv'. " +
      "Then call the device's connector tools (the `connector` field is the tool name prefix) with its id, name or alias. " +
      "Names are unique only within a site: when two places have the same name, pass the id or 'site / name'. " +
      "Optional filters narrow the list; matching is case-insensitive and also checks aliases.",
    risk: "read",
    input: {
      site: z.string().optional().describe("Filter by site, e.g. 'Haifa office'"),
      room: z.string().optional().describe("Filter by room, e.g. 'Meeting room 4'"),
      kind: z.string().optional().describe("Filter by kind: water_heater, plug, switch, light, ac, …"),
    },
    run: async (a) => {
      const has = (v: string | undefined, f: unknown) =>
        f === undefined || (v !== undefined && normalizeName(v).includes(normalizeName(String(f))));
      return directory
        .filter((d) => has(d.site, a.site) && has(d.room, a.room) && (a.kind === undefined || d.kind === a.kind))
        .sort((x, y) => `${x.site ?? ""}|${x.room ?? ""}|${x.name}`.localeCompare(`${y.site ?? ""}|${y.room ?? ""}|${y.name}`, "he"))
        // `can`: shared tools usable for this device (get_status, set_power, set_climate); tool wiring stays internal
        .map(({ capabilities: c, ...entry }) => ({ ...entry, can: CAPABILITIES.filter((k) => c?.[k] && allowed(c[k]!.tool)) }));
    },
  };
}

/**
 * Registers every tool. All calls go through one runner (src/core/runner.ts):
 *   policy (allow / ask / deny) → loop guard → confirmation → input check → tool (limits inside)
 * Every message a person may read comes from locales/<lang>/messages.tsv.
 */
export function createServer(cfg: AppConfig, opts: ServerOptions = {}): McpServer {
  const t = createTranslator(resolveLanguage(cfg));
  const server = new McpServer({ name: "gesher", version: VERSION });
  const { tools, directory } = buildAll(cfg, opts, t);
  const runner = createRunner(tools, cfg.policy, t);
  const hidden = cfg.tools === "core" ? coveredTools(directory) : new Set<string>();

  for (const tool of tools) {
    const decision = runner.decision(tool.name);
    if (decision === "deny") continue; // denied tools are not even shown to the model
    if (hidden.has(tool.name)) continue; // "core" mode: the shared tools cover it
    const input =
      decision === "ask"
        ? {
            ...tool.input,
            confirm: z.boolean().optional().describe("Set to true only after the user explicitly approved this exact action."),
          }
        : tool.input;
    server.registerTool(
      tool.name,
      {
        title: runner.title(tool.name),
        description: tool.description + (decision === "ask" ? " Requires user confirmation." : ""),
        inputSchema: input,
        annotations: { readOnlyHint: tool.risk === "read", destructiveHint: tool.risk === "critical" },
      },
      async (args: Record<string, unknown>) => toReply(await runner.run(tool.name, args)),
    );
  }
  registerSharedTools(server, directory, runner, t);
  registerPanel(server, { directory, runner, t, language: resolveLanguage(cfg) });
  return server;
}
