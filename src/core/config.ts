import { readFileSync } from "node:fs";
import { DEFAULT_LIMITS, type Limits } from "./types.js";
import type { PolicyRules } from "./policy.js";

export interface AppConfig {
  /** Language for messages people read: "en" (default) or "he". */
  language?: string;
  limits?: Partial<Limits>;
  policy?: PolicyRules;
  /** One section per connector id. A connector is enabled only if its section exists. */
  connectors: Record<string, unknown>;
}

/**
 * Loads config from the file in IL_HOME_MCP_CONFIG (default ./config.json).
 * Values like "${SENSIBO_API_KEY}" are replaced from environment variables,
 * so secrets never have to live in the file.
 */
export function loadConfig(path = process.env.IL_HOME_MCP_CONFIG ?? "config.json"): AppConfig {
  const raw = readFileSync(path, "utf8").replace(/\$\{(\w+)\}/g, (_, name: string) => {
    const v = process.env[name];
    if (v === undefined) throw new Error(`Config uses \${${name}} but the environment variable is not set`);
    return v;
  });
  const cfg = JSON.parse(raw) as AppConfig;
  cfg.connectors ??= {};
  return cfg;
}

export function resolveLimits(cfg: AppConfig): Limits {
  return { ...DEFAULT_LIMITS, ...(cfg.limits ?? {}) };
}
