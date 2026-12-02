import type { Decision, Risk } from "./types.js";

const DEFAULT_BY_RISK: Record<Risk, Decision> = {
  read: "allow",
  write: "ask",
  critical: "deny",
};

/**
 * Permission rules: tool name pattern -> decision. `*` is a wildcard.
 * The most specific (longest) matching pattern wins; otherwise the default by risk.
 *
 * Example: { "sensibo_*": "allow", "shelly_set_switch": "ask", "palgate_*": "deny" }
 */
export type PolicyRules = Record<string, Decision>;

function matches(pattern: string, name: string): boolean {
  const re = new RegExp("^" + pattern.split("*").map(escape).join(".*") + "$");
  return re.test(name);
}

function escape(s: string): string {
  return s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

export function decide(toolName: string, risk: Risk, rules: PolicyRules = {}): Decision {
  const hit = Object.keys(rules)
    .filter((p) => matches(p, toolName))
    .sort((a, b) => b.replace(/\*/g, "").length - a.replace(/\*/g, "").length)[0];
  const decision = hit ? rules[hit]! : DEFAULT_BY_RISK[risk];
  // A critical tool can never be loosened below "ask" by configuration.
  if (risk === "critical" && decision === "allow") return "ask";
  return decision;
}

/**
 * Stops an agent that repeats the same command again and again
 * (e.g. toggling a compressor or relay in a loop).
 */
export class LoopGuard {
  private history: { key: string; at: number }[] = [];

  constructor(
    private readonly maxRepeats = 3,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns true if this call should be blocked. */
  check(toolName: string, args: unknown): boolean {
    const key = toolName + ":" + JSON.stringify(args);
    const t = this.now();
    this.history = this.history.filter((h) => t - h.at < this.windowMs);
    const repeats = this.history.filter((h) => h.key === key).length;
    if (repeats >= this.maxRepeats) return true;
    this.history.push({ key, at: t });
    return false;
  }
}
