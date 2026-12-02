import { homedir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CONNECTORS } from "./connectors/index.js";
import { resolveLimits, type AppConfig } from "./core/config.js";
import { createTranslator, SOURCE_LANG, type Translate } from "./core/i18n.js";
import { decide, LoopGuard } from "./core/policy.js";
import { SafetyError, TranslatedError, type ConnectorContext, type ToolDef } from "./core/types.js";

export const VERSION = "0.2.6";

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
  const ctx: ConnectorContext = {
    limits: resolveLimits(cfg),
    fetch: opts.fetch ?? fetch,
    t,
    now: opts.now ?? (() => new Date()),
    dataDir: opts.dataDir ?? cfg.dataDir ?? process.env.GESHER_DATA_DIR ?? join(homedir(), ".gesher"),
    background: opts.background ?? false,
  };
  const tools: ToolDef[] = [];
  for (const [id, section] of Object.entries(cfg.connectors)) {
    const factory = CONNECTORS[id];
    if (!factory) throw new Error(`Unknown connector "${id}". Available: ${Object.keys(CONNECTORS).join(", ")}`);
    tools.push(...factory(section, ctx).tools());
  }
  return tools;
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

  for (const tool of buildTools(cfg, opts, t)) {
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
  return server;
}
