import { readFileSync } from "node:fs";
import { DEFAULT_LIMITS, type Limits } from "./types.js";
import type { PolicyRules } from "./policy.js";

export interface AppConfig {
  /** Language for messages people read: "en" (default) or "he". */
  language?: string;
  /** Folder for Gesher's small state files. Default: GESHER_DATA_DIR or ~/.gesher */
  dataDir?: string;
  limits?: Partial<Limits>;
  policy?: PolicyRules;
  /**
   * "all" (default): shared tools plus every connector tool.
   * "core": shared tools only, plus connector tools they don't cover (schedules, solar…).
   * Use "core" with many providers so the AI sees a short, stable tool list.
   */
  tools?: "all" | "core";
  /** One section per connector id. A connector is enabled only if its section exists. */
  connectors: Record<string, unknown>;
}

/**
 * Loads config from the file in GESHER_CONFIG (default ./config.json).
 * Values like "${SENSIBO_API_KEY}" are replaced from environment variables,
 * so secrets never have to live in the file.
 */
export function loadConfig(path = process.env.GESHER_CONFIG ?? "config.json"): AppConfig {
  // Strip a UTF-8 byte-order mark: Windows PowerShell 5.1 adds one when saving files.
  const raw = readFileSync(path, "utf8").replace(/^\uFEFF/, "").replace(/\$\{(\w+)\}/g, (_, name: string) => {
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
