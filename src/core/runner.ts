import { z } from "zod";
import type { Translate } from "./i18n.js";
import { decide, LoopGuard, type PolicyRules } from "./policy.js";
import { SafetyError, TranslatedError, type Decision, type ToolDef } from "./types.js";

/**
 * The one place every tool call passes through, whoever makes it: the AI, a shared tool
 * (gesher_set_power → switcher_set_power) or a click in the panel.
 *
 *   policy (allow / ask / deny) → loop guard → confirmation → input check → tool (limits inside) → result
 */

export type Outcome =
  | { kind: "ok"; data: unknown }
  | { kind: "confirm"; text: string }
  | { kind: "error"; text: string };

export type Reply = { content: { type: "text"; text: string }[]; isError?: boolean };

export function toReply(o: Outcome): Reply {
  if (o.kind === "ok") {
    const text = typeof o.data === "string" ? o.data : JSON.stringify(o.data, null, 2);
    return { content: [{ type: "text", text }] };
  }
  return { content: [{ type: "text", text: o.text }], ...(o.kind === "error" && { isError: true }) };
}

export interface Runner {
  tools: Map<string, ToolDef>;
  /** undefined = no such tool. */
  decision(name: string): Decision | undefined;
  title(name: string): string;
  /** Run a tool through the whole pipeline. `confirm` in args answers an "ask" decision. */
  run(name: string, args: Record<string, unknown>, opts?: { loopGuard?: boolean }): Promise<Outcome>;
  /** Turn any thrown error into the user's language. */
  explain(e: unknown): string;
}

export function createRunner(tools: ToolDef[], policy: PolicyRules | undefined, t: Translate): Runner {
  const byName = new Map(tools.map((x) => [x.name, x]));
  const loop = new LoopGuard();
  const decision = (name: string) => {
    const tool = byName.get(name);
    return tool ? decide(tool.name, tool.risk, policy) : undefined;
  };
  const title = (name: string) => t(`tool.${name}.title`);
  const explain = (e: unknown) => {
    if (e instanceof TranslatedError) {
      const msg = t(e.key, e.params);
      return e instanceof SafetyError ? t("safety.refused", { message: msg }) : msg;
    }
    return t("error.generic", { message: e instanceof Error ? e.message : String(e) });
  };

  return {
    tools: byName,
    decision,
    title,
    explain,
    async run(name, args, opts = {}) {
      const tool = byName.get(name);
      const d = decision(name);
      if (!tool || d === undefined || d === "deny") return { kind: "error", text: t("error.not_allowed", { action: name }) };
      const { confirm, ...rest } = args;
      if (opts.loopGuard !== false && loop.check(name, rest)) return { kind: "error", text: t("loop.blocked", { tool: name }) };
      if (d === "ask" && confirm !== true) {
        return { kind: "confirm", text: t("confirm.needed", { action: title(name), args: JSON.stringify(rest) }) };
      }
      const parsed = z.object(tool.input).safeParse(rest);
      if (!parsed.success) {
        const details = parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
        return { kind: "error", text: t("error.invalid_input", { tool: name, details }) };
      }
      try {
        return { kind: "ok", data: await tool.run(parsed.data as Record<string, unknown>) };
      } catch (e) {
        return { kind: "error", text: explain(e) };
      }
    },
  };
}
