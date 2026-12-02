import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { toReply, type Outcome, type Runner } from "./core/runner.js";
import type { Translate } from "./core/i18n.js";
import { CAPABILITIES, findDevice, type Capability, type DirectoryEntry } from "./core/types.js";

/**
 * Shared tools: one tool per capability, for every brand. The AI learns three verbs instead of
 * eight tools per provider, so Gesher stays usable with many providers. Each call is forwarded
 * to the device's own connector tool through the runner, so every safety rule still applies.
 */

const DEVICE = z.string().describe("Device id, name or alias (see gesher_list_devices). If two places share a name, use the id or 'site / name'.");
const CONFIRM = z.boolean().optional().describe("Set to true only after the user explicitly approved this exact action.");

/** Capabilities of a device that the policy lets this user use. */
export function allowedCapabilities(d: DirectoryEntry, runner: Runner): Capability[] {
  return CAPABILITIES.filter((c) => {
    const call = d.capabilities?.[c];
    const decision = call ? runner.decision(call.tool) : undefined;
    return decision !== undefined && decision !== "deny";
  });
}

/** Read a device's state through its status capability; picks the device's item from list answers. */
export async function readStatus(d: DirectoryEntry, runner: Runner, opts: { loopGuard?: boolean } = {}): Promise<Outcome> {
  const call = d.capabilities?.status;
  if (!call) return { kind: "error", text: "no status capability" };
  const o = await runner.run(call.tool, call.args, opts);
  if (o.kind === "ok" && Array.isArray(o.data)) {
    const item = (o.data as Record<string, unknown>[]).find((x) => x.id === call.pick);
    return { kind: "ok", data: item ?? {} };
  }
  return o;
}

export function registerSharedTools(server: McpServer, directory: DirectoryEntry[], runner: Runner, t: Translate): void {
  const resolve = (ref: string, capability: Capability) => {
    const d = findDevice(directory, ref);
    if (!allowedCapabilities(d, runner).includes(capability)) {
      return { error: t("error.capability_missing", { device: d.name ?? d.id, capability }) };
    }
    return { d, call: d.capabilities![capability]! };
  };
  const guarded = (fn: (a: Record<string, unknown>) => Promise<Outcome>) => async (a: Record<string, unknown>) => {
    try {
      return toReply(await fn(a));
    } catch (e) {
      return toReply({ kind: "error", text: runner.explain(e) });
    }
  };
  const where = (d: DirectoryEntry) => ({ device: d.id, name: d.name, site: d.site ?? null, room: d.room ?? null });

  server.registerTool(
    "gesher_get_status",
    {
      title: t("tool.gesher_get_status.title"),
      description:
        "Read the state of ANY device, whatever the brand: on/off, live values, and state_source " +
        "(measured = seen on the device; reported = the vendor's service says so; assumed = last infrared command, unconfirmed).",
      inputSchema: { device: DEVICE },
      annotations: { readOnlyHint: true },
    },
    guarded(async (a) => {
      const r = resolve(String(a.device), "status");
      if ("error" in r) return { kind: "error", text: r.error! };
      const o = await readStatus(r.d, runner);
      return o.kind === "ok" ? { kind: "ok", data: { ...where(r.d), ...(o.data as object) } } : o;
    }),
  );

  server.registerTool(
    "gesher_set_power",
    {
      title: t("tool.gesher_set_power.title"),
      description:
        "Turn ANY device on or off, whatever the brand. `minutes` sets an automatic switch-off where the device supports it " +
        "(water heaters always get one, within the safety limit). May require user confirmation.",
      inputSchema: {
        device: DEVICE,
        on: z.boolean(),
        minutes: z.number().int().positive().optional().describe("Auto-off after N minutes"),
        confirm: CONFIRM,
      },
    },
    guarded(async (a) => {
      const r = resolve(String(a.device), "power");
      if ("error" in r) return { kind: "error", text: r.error! };
      const args = { ...r.call.args, on: a.on, ...(a.minutes !== undefined && { minutes: a.minutes }), confirm: a.confirm };
      return runner.run(r.call.tool, args);
    }),
  );

  server.registerTool(
    "gesher_set_climate",
    {
      title: t("tool.gesher_set_climate.title"),
      description:
        "Change an AC or heater, whatever the brand: mode, target temperature (°C), fan. `on` is REQUIRED with every change " +
        "(infrared ACs receive the full state and can't report it). 'Set the AC to 22' means on: true, target 22. May require user confirmation.",
      inputSchema: {
        device: DEVICE,
        on: z.boolean(),
        mode: z.enum(["cool", "heat", "fan", "dry", "auto"]).optional(),
        target_temperature_c: z.number().int().optional(),
        fan_level: z.enum(["low", "medium", "high", "auto"]).optional(),
        confirm: CONFIRM,
      },
    },
    guarded(async (a) => {
      const r = resolve(String(a.device), "climate");
      if ("error" in r) return { kind: "error", text: r.error! };
      const { device: _d, ...settings } = a;
      const defined = Object.fromEntries(Object.entries(settings).filter(([, v]) => v !== undefined));
      return runner.run(r.call.tool, { ...r.call.args, ...defined });
    }),
  );
}

/** Connector tools fully covered by a shared capability; hidden from the AI in "core" mode. */
export function coveredTools(directory: DirectoryEntry[]): Set<string> {
  const names = new Set<string>();
  for (const d of directory) for (const c of CAPABILITIES) if (d.capabilities?.[c]) names.add(d.capabilities[c]!.tool);
  return names;
}
