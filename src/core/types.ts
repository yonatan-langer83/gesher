import type { ZodRawShape } from "zod";

/**
 * How dangerous a tool is. Drives the default permission:
 *  - read:     only reads state (temperature, power, status)      -> allow
 *  - write:    changes a device (turn on AC, switch boiler)        -> ask
 *  - critical: safety/security relevant (gates, alarms, mains cut) -> deny
 */
export type Risk = "read" | "write" | "critical";

export type Decision = "allow" | "ask" | "deny";

/** One action an AI model can take. Every connector exposes a list of these. */
export interface ToolDef {
  /** Unique, snake_case, prefixed with the connector id, e.g. `shelly_set_switch`. */
  name: string;
  title: string;
  description: string;
  risk: Risk;
  input: ZodRawShape;
  run(args: Record<string, unknown>): Promise<unknown>;
}

/** A vendor integration (Shelly, Sensibo, SolarEdge, Switcher, ...). */
export interface Connector {
  /** Short lowercase id, used as tool name prefix. */
  id: string;
  /** Vendor / product name for humans. */
  vendor: string;
  tools(): ToolDef[];
}

/** Factory every connector module exports. Receives its own config section. */
export type ConnectorFactory<C = unknown> = (config: C, ctx: ConnectorContext) => Connector;

export interface ConnectorContext {
  limits: Limits;
  /** Injected so tests can mock the network. */
  fetch: typeof fetch;
}

/** Hard physical safety limits. The AI can never go beyond these. */
export interface Limits {
  /** Maximum minutes a boiler / heavy load relay may be switched on in one command. */
  boilerMaxMinutes: number;
  acMinTempC: number;
  acMaxTempC: number;
}

export const DEFAULT_LIMITS: Limits = {
  boilerMaxMinutes: 90,
  acMinTempC: 16,
  acMaxTempC: 30,
};

/** Error shown to the model as a normal message, not a crash. */
export class SafetyError extends Error {}
