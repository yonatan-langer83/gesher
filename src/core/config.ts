import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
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
   * "core" (default since 0.5.3): shared tools only, plus connector tools they don't cover (solar…).
   *   The AI sees a short, stable tool list (docs/design/EFFICIENCY.md R2).
   * "all": also every connector's own tools (switcher_set_power, shelly_set_switch, …).
   */
  tools?: "all" | "core";
  /** One section per connector id. A connector is enabled only if its section exists. */
  connectors: Record<string, unknown>;
}

/**
 * Where the config lives: GESHER_CONFIG if set; else ./config.json if it exists (people who run
 * from a source folder); else ~/.gesher/config.json (what `gesher setup` writes).
 */
export function defaultConfigPath(env = process.env, cwd = process.cwd(), home = homedir()): string {
  if (env.GESHER_CONFIG) return env.GESHER_CONFIG;
  const local = join(cwd, "config.json");
  return existsSync(local) ? local : join(home, ".gesher", "config.json");
}

/**
 * Loads config from the file in GESHER_CONFIG (default: see defaultConfigPath).
 * Values like "${SENSIBO_API_KEY}" are replaced from environment variables,
 * so secrets never have to live in the file.
 */
export function loadConfig(path = defaultConfigPath()): AppConfig {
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
