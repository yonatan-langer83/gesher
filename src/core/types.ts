import type { ZodRawShape } from "zod";
import type { Params, Translate } from "./i18n.js";
import { nameProblem } from "./names.js";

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
  /** Provider name for people ("Switcher"); filled from the connector. */
  vendor?: string;
  /**
   * What this device can do, in shared terms, and which of its connector's tools does it.
   * The shared tools (gesher_get_status, gesher_set_power, gesher_set_climate) and the panel
   * call these tools through the normal safety pipeline, so every rule applies.
   */
  capabilities?: Capabilities;
}

/** Shared vocabulary for what a device is. New kinds are added here first (docs/ONBOARDING.md). */
export const DEVICE_KINDS = ["water_heater", "switch", "plug", "light", "ac", "heater", "shutter", "solar", "pump", "other"] as const;

/** Shared capability names. One shared tool per capability, whatever the brand. */
export const CAPABILITIES = ["status", "power", "climate", "schedules"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export interface Capabilities {
  /** Read state. If the tool returns a list, `pick` is the id of this device's item. */
  status: CapabilityCall & { pick?: string };
  /** On/off; the caller adds `on` and, if given, `minutes`. */
  power?: CapabilityCall;
  /** AC / heating: the caller adds `on`, `mode`, `target_temperature_c`, `fan_level`. */
  climate?: CapabilityCall;
  /**
   * Schedules stored on the device. `tool` lists them; the answer is a list of
   * { schedule_id, start_time, end_time, duration, days, recurring, one_time }.
   * `create` receives start (HH:MM), duration_minutes, days (weekday names, only to repeat);
   * `delete` receives schedule_id.
   */
  schedules?: CapabilityCall & { create: CapabilityCall; delete: CapabilityCall };
}

/** Every connector tool a capability uses (schedules has three). */
export function capabilityTools(c: Capabilities | undefined): string[] {
  if (!c) return [];
  const out: string[] = [];
  for (const k of CAPABILITIES) {
    const call = c[k];
    if (!call) continue;
    out.push(call.tool);
    if (k === "schedules") out.push(c.schedules!.create.tool, c.schedules!.delete.tool);
  }
  return out;
}

/** Weekdays in the shared vocabulary (schedules). */
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** A connector tool plus the fixed arguments that select this device. */
export interface CapabilityCall {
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
 * Shared helper: find a configured device by id, name, alias or "site / name", or throw a translated error.
 * With exactly one device configured, a read may leave the name out ("what's the boiler doing?").
 * An action never may: a call that lost its arguments must not switch anything (EFFICIENCY.md R6).
 */
type Findable = { id: string; name?: string; aliases?: string[]; site?: string };
export function findDevice<D extends Findable>(devices: D[], ref: string | undefined, opts: { action?: boolean } = {}): D {
  if (ref === undefined || ref.trim() === "") {
    if (devices.length === 1 && !opts.action) return devices[0]!;
    throw new UserError("error.device_required", { known: deviceLabels(devices).slice(0, 10).join(", ") });
  }
  const byId = devices.find((x) => x.id === ref);
  if (byId) return byId;
  // "Haifa office / my office" or "my office (Haifa office)" picks the place explicitly.
  const slash = /^(.+?)\s*\/\s*(.+)$/.exec(ref); // "site / name"
  const paren = /^(.+?)\s*\((.+)\)\s*$/.exec(ref); // "name (site)"
  const [sitePart, namePart] = slash ? [slash[1]!, slash[2]!] : paren ? [paren[2]!, paren[1]!] : [undefined, ref];
  const site = sitePart === undefined ? undefined : normalizeName(sitePart);
  const key = normalizeName(namePart);
  const named = (x: D) => [x.name, ...(x.aliases ?? [])].some((n) => n !== undefined && normalizeName(n) === key);
  let byName = devices.filter(named);
  if (site !== undefined) {
    byName = byName.filter((x) => x.site !== undefined && normalizeName(x.site) === site);
    // A name may itself contain "/" or "(…)": then the whole text is the name.
    if (byName.length === 0) byName = devices.filter((x) => [x.name, ...(x.aliases ?? [])].some((n) => n !== undefined && normalizeName(n) === normalizeName(ref)));
  }
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) {
    const matches = byName.map((x) => (x.site ? `${x.id} (${x.site})` : x.id)).join(", ");
    const first = byName.find((x) => x.site) ?? byName[0]!;
    const example = first.site ? `${first.site} / ${namePart.trim()}` : first.id;
    throw new UserError("error.device_ambiguous", { device: ref, matches, example });
  }
  throw new UserError("error.unknown_device", { device: ref, known: closestLabels(devices, namePart).join(", ") });
}

/** "name (site)" for each device, or the id when a name can't be shown (see names.ts). */
export function deviceLabels(devices: Findable[]): string[] {
  return devices.map(label);
}
function label(d: Findable): string {
  const name = d.name && !nameProblem(d.name) ? d.name : d.id;
  const site = d.site && !nameProblem(d.site) ? d.site : undefined;
  return site ? `${name} (${site})` : name;
}

/** Up to 5 devices whose names look most like what was asked; all of them if there are few. */
function closestLabels(devices: Findable[], asked: string): string[] {
  if (devices.length <= 5) return deviceLabels(devices);
  const a = normalizeName(asked);
  const score = (d: Findable) =>
    Math.min(
      ...[d.id, d.name, ...(d.aliases ?? [])]
        .filter((n): n is string => n !== undefined && !nameProblem(n))
        .map((n) => {
          const b = normalizeName(n);
          return b.includes(a) || a.includes(b) ? 0 : editDistance(a, b);
        }),
    );
  return [...devices].sort((x, y) => score(x) - score(y)).slice(0, 5).map(label);
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length]!;
}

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
