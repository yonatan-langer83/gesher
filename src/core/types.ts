import type { ZodRawShape } from "zod";
import type { Params, Translate } from "./i18n.js";

/**
 * How dangerous a tool is. Drives the default permission:
 *  - read:     only reads state (temperature, power, status)      -> allow
 *  - write:    changes a device (turn on AC, switch boiler)        -> ask
 *  - critical: safety/security relevant (gates, alarms, mains cut) -> deny
 */
export type Risk = "read" | "write" | "critical";

export type Decision = "allow" | "ask" | "deny";

/**
 * One action an AI model can take. Every connector exposes a list of these.
 * The human-readable title is NOT here: it lives in locales/<lang>/messages.tsv
 * under `tool.<name>.title`, so every language has one home.
 */
export interface ToolDef {
  /** Unique, snake_case, prefixed with the connector id, e.g. `shelly_set_switch`. */
  name: string;
  /** For the AI model. English, precise, with units. */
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
  /** The configured devices, for the shared device directory (gesher_list_devices). */
  devices?(): DirectoryEntry[];
}

/**
 * How people name a device. Shared by every connector, so "the AC in my office in Haifa" or
 * "the shutters in meeting room 4 in Tel Aviv" can be resolved the same way for every brand.
 */
export interface DeviceNaming {
  /** Short stable id, e.g. "haifa-office-ac". */
  id: string;
  /** Display name, in the language people use, e.g. "מזגן משרד". */
  name: string;
  /** Other names people use, in any language: ["office AC", "המזגן במשרד"]. */
  aliases?: string[];
  /** Building or location, e.g. "Haifa office", "Home". */
  site?: string;
  /** Room or area, e.g. "Meeting room 4", "Living room". */
  room?: string;
}

/** One line in the shared device directory. */
export interface DirectoryEntry extends DeviceNaming {
  /** What it is: water_heater, plug, light, ac, solar, shutter, … */
  kind: string;
  /** Connector id; its tools start with this prefix. */
  connector: string;
  /**
   * How the panel reads and switches this device. Always through the normal tools, so
   * every safety rule (policy, confirmation, limits, loop guard) applies to clicks as well.
   */
  panel?: {
    status: PanelCall & { /** The status tool returns a list: pick the item with this id. */ pick?: string };
    power?: PanelCall;
  };
}

/** A tool call the panel makes; it adds `on` (and `minutes`) to `args` for power. */
export interface PanelCall {
  tool: string;
  args: Record<string, unknown>;
}

/** Factory every connector module exports. Receives its own config section. */
export type ConnectorFactory<C = unknown> = (config: C, ctx: ConnectorContext) => Connector;

export interface ConnectorContext {
  limits: Limits;
  /** Injected so tests can mock the network. */
  fetch: typeof fetch;
  /** Translate a message key into the configured language. */
  t: Translate;
  /** Current local time; injected so tests can fix the clock. */
  now: () => Date;
  /** Folder for small state files (e.g. one-time schedules to clean up). */
  dataDir: string;
  /** True in the real server: connectors may start timers and background cleanup. */
  background: boolean;
}

/**
 * Where an on/off state comes from. Every status a connector returns carries one.
 *  - measured: the device switches or meters the power itself (relay, power meter)
 *  - reported: the appliance reports its own state (e.g. an AC with its own Wi-Fi module)
 *  - assumed:  the last command sent one-way (infrared); the appliance cannot answer
 */
export type StateSource = "measured" | "reported" | "assumed";

/**
 * Infrared AC controllers send the full state (power, mode, temperature, fan) with every command,
 * filling missing fields from their own memory. If someone used the AC's own remote, that memory
 * is wrong, and a "temperature only" change could switch the AC off or on. So any settings change
 * must say explicitly whether the AC should be on or off.
 */
export function requireExplicitPower(args: Record<string, unknown>, settings: string[]): void {
  const changesSettings = settings.some((k) => args[k] !== undefined);
  if (args.on === undefined && changesSettings) throw new UserError("error.ac_power_required");
  if (args.on === undefined && !changesSettings) throw new UserError("error.nothing_to_change");
}

/** Hard physical safety limits. The AI can never go beyond these. */
export interface Limits {
  /** Maximum minutes a boiler / heavy load may be switched on in one command. */
  boilerMaxMinutes: number;
  acMinTempC: number;
  acMaxTempC: number;
}

export const DEFAULT_LIMITS: Limits = {
  boilerMaxMinutes: 90,
  acMinTempC: 16,
  acMaxTempC: 30,
};

/** An error that carries a message key; translated when shown. */
export class TranslatedError extends Error {
  constructor(
    readonly key: string,
    readonly params: Params = {},
  ) {
    super(key);
  }
}

/** A refused action: a safety limit was hit. */
export class SafetyError extends TranslatedError {}

/** A normal, expected error (unknown device, ...). */
export class UserError extends TranslatedError {}

/**
 * Shared helper: find a configured device by id or throw a translated error.
 * With exactly one device configured, the id may be left out ("what's the boiler doing?").
 */
export function findDevice<D extends { id: string; name?: string; aliases?: string[] }>(devices: D[], ref: string | undefined): D {
  const known = devices.map((x) => x.id).join(", ");
  if (ref === undefined || ref.trim() === "") {
    if (devices.length === 1) return devices[0]!;
    throw new UserError("error.device_required", { known });
  }
  const byId = devices.find((x) => x.id === ref);
  if (byId) return byId;
  // Also accept the display name or an alias (case- and space-insensitive).
  const key = normalizeName(ref);
  const byName = devices.filter((x) => [x.name, ...(x.aliases ?? [])].some((n) => n !== undefined && normalizeName(n) === key));
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) throw new UserError("error.device_ambiguous", { device: ref, matches: byName.map((x) => x.id).join(", ") });
  throw new UserError("error.unknown_device", { device: ref, known });
}

/** Lowercase, trimmed, single spaces; Hebrew and other scripts unchanged. */
export function normalizeName(s: string): string {
  return s.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
}

/** Pick the naming fields of a configured device for the directory. */
export function naming(d: DeviceNaming): DeviceNaming {
  return { id: d.id, name: d.name, ...(d.aliases && { aliases: d.aliases }), ...(d.site && { site: d.site }), ...(d.room && { room: d.room }) };
}

/** Shared boiler / heavy-load rule used by every relay connector. */
export function checkBoilerMinutes(limits: Limits, minutes: number | undefined): number {
  const m = minutes ?? limits.boilerMaxMinutes;
  if (m > limits.boilerMaxMinutes) {
    throw new SafetyError("safety.boiler_max", { minutes: m, max: limits.boilerMaxMinutes });
  }
  return m;
}
