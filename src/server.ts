import { homedir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CONNECTORS } from "./connectors/index.js";
import { resolveLimits, type AppConfig } from "./core/config.js";
import { createTranslator, SOURCE_LANG, type Translate } from "./core/i18n.js";
import { decide, LoopGuard } from "./core/policy.js";
import { registerPanel } from "./panel.js";
import {
  normalizeName,
  SafetyError,
  TranslatedError,
  type ConnectorContext,
  type DirectoryEntry,
  type ToolDef,
} from "./core/types.js";

export const VERSION = "0.2.11";

type Text = { content: { type: "text"; text: string }[]; isError?: boolean };
const reply = (data: unknown, isError = false): Text => ({
  content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }],
  ...(isError && { isError: true }),
});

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
    directory.push(...(connector.devices?.() ?? []));
  }
  assertUniqueNames(directory);
  return { tools: [directoryTool(directory), ...tools], directory };
}

/**
 * Names and aliases must be unique across ALL devices of a user, every brand included,
 * so "the AC" or "מזגן משרד" always means exactly one device. Ids must be unique too.
 * Checked at startup: a duplicate is a configuration error, not something to guess at runtime.
 */
export function assertUniqueNames(directory: DirectoryEntry[]): void {
  const seen = new Map<string, string>();
  const problems: string[] = [];
  for (const d of directory) {
    const labels = new Set([d.id, d.name, ...(d.aliases ?? [])].map(normalizeName));
    for (const label of labels) {
      const owner = seen.get(label);
      if (owner !== undefined && owner !== d.id) problems.push(`"${label}" is used by both "${owner}" and "${d.id}"`);
      else seen.set(label, d.id);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      "Device names, aliases and ids must be unique across all devices. Fix config.json: " + problems.join("; "),
    );
  }
}

/**
 * One list of every configured device, across all brands, with site, room and aliases.
 * The AI uses it to resolve requests like "the AC in my office in Haifa".
 */
function directoryTool(directory: DirectoryEntry[]): ToolDef {
  return {
    name: "gesher_list_devices",
    description:
      "List ALL configured devices across all brands, grouped by site and room, with names and aliases. " +
      "Use it first to resolve requests like 'the AC in my office in Haifa' or 'the shutters in meeting room 4 in Tel Aviv'. " +
      "Then call the device's connector tools (the `connector` field is the tool name prefix) with its id, name or alias. " +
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
        .map(({ panel: _panel, ...entry }) => entry); // panel wiring is internal
    },
  };
}

/**
 * Wraps every tool in the safety pipeline:
 *   loop guard -> permission (allow / ask / deny) -> hard limits (inside the tool) -> vendor API
 * Every message a person may read comes from locales/<lang>/messages.tsv.
 */
export function createServer(cfg: AppConfig, opts: ServerOptions = {}): McpServer {
  const t = createTranslator(resolveLanguage(cfg));
  const server = new McpServer({ name: "gesher", version: VERSION });
  const loop = new LoopGuard();

  const { tools, directory } = buildAll(cfg, opts, t);
  for (const tool of tools) {
    const decision = decide(tool.name, tool.risk, cfg.policy);
    if (decision === "deny") continue; // denied tools are not even shown to the model

    const title = t(`tool.${tool.name}.title`);
    const input =
      decision === "ask"
        ? {
            ...tool.input,
            confirm: z
              .boolean()
              .optional()
              .describe("Set to true only after the user explicitly approved this exact action."),
          }
        : tool.input;

    server.registerTool(
      tool.name,
      {
        title,
        description: tool.description + (decision === "ask" ? " Requires user confirmation." : ""),
        inputSchema: input,
        annotations: { readOnlyHint: tool.risk === "read", destructiveHint: tool.risk === "critical" },
      },
      async (args: Record<string, unknown>) => {
        const { confirm, ...rest } = args;
        if (loop.check(tool.name, rest)) {
          return reply(t("loop.blocked", { tool: tool.name }), true);
        }
        if (decision === "ask" && confirm !== true) {
          return reply(t("confirm.needed", { action: title, args: JSON.stringify(rest) }));
        }
        try {
          return reply(await tool.run(rest));
        } catch (e) {
          if (e instanceof TranslatedError) {
            const msg = t(e.key, e.params);
            return reply(e instanceof SafetyError ? t("safety.refused", { message: msg }) : msg, true);
          }
          return reply(t("error.generic", { message: e instanceof Error ? e.message : String(e) }), true);
        }
      },
    );
  }
  registerPanel(server, { tools, directory, policy: cfg.policy, t, language: resolveLanguage(cfg) });
  return server;
}
