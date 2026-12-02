import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CONNECTORS } from "./connectors/index.js";
import { resolveLimits, type AppConfig } from "./core/config.js";
import { decide, LoopGuard } from "./core/policy.js";
import { SafetyError, type ConnectorContext, type ToolDef } from "./core/types.js";

export const VERSION = "0.1.0";

type Text = { content: { type: "text"; text: string }[]; isError?: boolean };
const reply = (data: unknown, isError = false): Text => ({
  content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }],
  ...(isError && { isError: true }),
});

export function buildTools(cfg: AppConfig, fetchImpl: typeof fetch = fetch): ToolDef[] {
  const ctx: ConnectorContext = { limits: resolveLimits(cfg), fetch: fetchImpl };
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
 */
export function createServer(cfg: AppConfig, fetchImpl: typeof fetch = fetch): McpServer {
  const server = new McpServer({ name: "il-home-mcp", version: VERSION });
  const loop = new LoopGuard();

  for (const tool of buildTools(cfg, fetchImpl)) {
    const decision = decide(tool.name, tool.risk, cfg.policy);
    if (decision === "deny") continue; // denied tools are not even shown to the model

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
        title: tool.title,
        description: tool.description + (decision === "ask" ? " Requires user confirmation." : ""),
        inputSchema: input,
        annotations: { readOnlyHint: tool.risk === "read", destructiveHint: tool.risk === "critical" },
      },
      async (args: Record<string, unknown>) => {
        const { confirm, ...rest } = args;
        if (loop.check(tool.name, rest)) {
          return reply(
            `Blocked: ${tool.name} was called with the same arguments 3 times within a minute. ` +
              "Stop and check with the user.",
            true,
          );
        }
        if (decision === "ask" && confirm !== true) {
          return reply(
            `Confirmation needed. Ask the user to approve: ${tool.title} with ${JSON.stringify(rest)}. ` +
              "If they approve, call this tool again with confirm: true.",
          );
        }
        try {
          return reply(await tool.run(rest));
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          return reply(e instanceof SafetyError ? `Safety limit: ${msg}` : `Error: ${msg}`, true);
        }
      },
    );
  }
  return server;
}
