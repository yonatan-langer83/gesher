import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { toReply, type Outcome, type Runner } from "./core/runner.js";
import type { Translate } from "./core/i18n.js";
import { CAPABILITIES, capabilityTools, findDevice, UserError, WEEKDAYS, type Capabilities, type Capability, type DirectoryEntry } from "./core/types.js";

/**
 * Shared tools: one tool per capability, for every brand. The AI learns a few verbs instead of
 * several tools per provider, so Gesher stays usable with many providers. Each call is forwarded
 * to the device's own connector tool through the runner, so every safety rule still applies.
 *
 * Kept short on purpose (docs/design/EFFICIENCY.md): the device list is in gesher_list_devices'
 * description, descriptions are one or two sentences, answers are compact.
 */

/**
 * The argument is called `target`, never `device`: some MCP bridges (Claude's link to a user's
 * computer, Dec 2026) use "device" themselves and drop an argument of that name before it reaches
 * Gesher. Optional in the schema so that a call that lost it gets Gesher's clear answer instead of
 * a schema error. Required in practice.
 */
const DEVICE = z.string().optional().describe("Required. A device name, alias or [id] from gesher_list_devices' list; 'site / name' if two places share a name.");
const DEVICES = z
  .union([z.string(), z.array(z.string()).min(1)])
  .optional()
  .describe("Required. One device, or a list of up to 10 (names, aliases or [ids] from gesher_list_devices' list).");
const CONFIRM = z.boolean().optional().describe("Set to true only after the user explicitly approved this exact action.");
export const MAX_DEVICES_PER_CALL = 10;
/** A status read this recent, with no command sent since, is reused (EFFICIENCY.md R13). */
export const STATUS_REUSE_MS = 10_000;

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
  const resolve = <C extends Capability>(ref: unknown, capability: C, action: boolean) => {
    const d = findDevice(directory, typeof ref === "string" ? ref : undefined, { action });
    if (!allowedCapabilities(d, runner).includes(capability)) {
      throw new UserError("error.capability_missing", { device: d.name ?? d.id, capability });
    }
    return { d, call: d.capabilities![capability] as NonNullable<Capabilities[C]> };
  };
  /** One or several devices; every name is resolved before anything runs. */
  const resolveMany = <C extends Capability>(ref: unknown, capability: C, action: boolean) => {
    const refs = Array.isArray(ref) ? ref : [ref];
    if (refs.length > MAX_DEVICES_PER_CALL) throw new UserError("error.too_many_devices", { max: MAX_DEVICES_PER_CALL });
    return { many: Array.isArray(ref), hits: refs.map((x) => resolve(x, capability, action)) };
  };
  const guarded = (tool: string, fn: (a: Record<string, unknown>) => Promise<Outcome>) => async (a: Record<string, unknown>) =>
    toReply(
      await runner.attempt(`${tool}:${JSON.stringify(a)}`, async () => {
        try {
          return await fn(a);
        } catch (e) {
          return { kind: "error", text: runner.explain(e) };
        }
      }),
    );
  const where = (d: DirectoryEntry) => ({ device: d.id, name: d.name, ...(d.site && { site: d.site }), ...(d.room && { room: d.room }) });

  const recent = new Map<string, { at: number; writes: number; data: unknown }>();
  const status = async (d: DirectoryEntry): Promise<Outcome> => {
    const hit = recent.get(d.id);
    const now = Date.now();
    if (hit && hit.writes === runner.writes && now - hit.at < STATUS_REUSE_MS) {
      return { kind: "ok", data: { ...where(d), ...(hit.data as object), age_s: Math.round((now - hit.at) / 1000) } };
    }
    const o = await readStatus(d, runner);
    if (o.kind !== "ok") return o;
    recent.set(d.id, { at: now, writes: runner.writes, data: o.data });
    return { kind: "ok", data: { ...where(d), ...(o.data as object) } };
  };

  /** Several devices: one answer listing each result; an error only if every one failed. */
  const combine = (results: { d: DirectoryEntry; o: Outcome }[]): Outcome => {
    const data = results.map(({ d, o }) =>
      o.kind === "ok" ? (o.data as object) : { ...where(d), error: o.text },
    );
    return results.every(({ o }) => o.kind === "error") ? { kind: "error", text: JSON.stringify(data) } : { kind: "ok", data };
  };

  server.registerTool(
    "gesher_get_status",
    {
      title: t("tool.gesher_get_status.title"),
      description:
        "Read the state of one or several devices, any brand. state_source: measured (seen on the device), reported (vendor's service), " +
        "assumed (last infrared command, unconfirmed).",
      inputSchema: { target: DEVICES },
      annotations: { readOnlyHint: true },
    },
    guarded("gesher_get_status", async (a) => {
      const { many, hits } = resolveMany(a.target, "status", false);
      if (!many) return status(hits[0]!.d);
      return combine(await Promise.all(hits.map(async ({ d }) => ({ d, o: await status(d) }))));
    }),
  );

  server.registerTool(
    "gesher_set_power",
    {
      title: t("tool.gesher_set_power.title"),
      description:
        "Turn one or several devices on or off, any brand; the answer includes the new state. `minutes`: automatic switch-off " +
        "(water heaters always get one, within the safety limit). May require user confirmation.",
      inputSchema: {
        target: DEVICES,
        on: z.boolean(),
        minutes: z.number().int().positive().optional().describe("Auto-off after N minutes"),
        confirm: CONFIRM,
      },
    },
    guarded("gesher_set_power", async (a) => {
      const { many, hits } = resolveMany(a.target, "power", true);
      const argsFor = (call: (typeof hits)[number]["call"]) => ({
        ...call.args,
        on: a.on,
        ...(a.minutes !== undefined && { minutes: a.minutes }),
      });
      if (!many) return runner.run(hits[0]!.call.tool, { ...argsFor(hits[0]!.call), confirm: a.confirm });
      // One confirmation for the whole list, before anything is switched.
      if (a.confirm !== true && hits.some(({ call }) => runner.decision(call.tool) === "ask")) {
        const devices = hits.map(({ d }) => d.name ?? d.id);
        return {
          kind: "confirm",
          text: t("confirm.needed", {
            action: runner.title("gesher_set_power"),
            args: JSON.stringify({ devices, on: a.on, ...(a.minutes !== undefined && { minutes: a.minutes }) }),
          }),
        };
      }
      const results: { d: DirectoryEntry; o: Outcome }[] = [];
      for (const { d, call } of hits) results.push({ d, o: await runner.run(call.tool, { ...argsFor(call), confirm: a.confirm }) });
      return combine(results);
    }),
  );

  server.registerTool(
    "gesher_set_climate",
    {
      title: t("tool.gesher_set_climate.title"),
      description:
        "Change an AC or heater, any brand: mode, target temperature (°C), fan. `on` is REQUIRED with every change " +
        "(infrared ACs can't report their state). 'Set the AC to 22' means on: true, target 22. May require user confirmation.",
      inputSchema: {
        target: DEVICE,
        on: z.boolean(),
        mode: z.enum(["cool", "heat", "fan", "dry", "auto"]).optional(),
        target_temperature_c: z.number().int().optional(),
        fan_level: z.enum(["low", "medium", "high", "auto"]).optional(),
        confirm: CONFIRM,
      },
    },
    guarded("gesher_set_climate", async (a) => {
      const r = resolve(a.target, "climate", true);
      const { target: _d, ...settings } = a;
      const defined = Object.fromEntries(Object.entries(settings).filter(([, v]) => v !== undefined));
      return runner.run(r.call.tool, { ...r.call.args, ...defined });
    }),
  );

  server.registerTool(
    "gesher_list_schedules",
    {
      title: t("tool.gesher_list_schedules.title"),
      description: "List the schedules stored on a device: schedule_id, start and end time, days, recurring, one_time.",
      inputSchema: { target: DEVICE },
      annotations: { readOnlyHint: true },
    },
    guarded("gesher_list_schedules", async (a) => {
      const r = resolve(a.target, "schedules", false);
      return runner.run(r.call.tool, r.call.args);
    }),
  );

  server.registerTool(
    "gesher_create_schedule",
    {
      title: t("tool.gesher_create_schedule.title"),
      description:
        "Store a schedule on a device: on at `start` (HH:MM, local time) for `duration_minutes`. Runs ONCE by default " +
        "(today, or tomorrow if the time has passed); pass `days` ONLY when the user asks for a repeat. May require user confirmation.",
      inputSchema: {
        target: DEVICE,
        start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe("24h HH:MM, e.g. 06:00"),
        duration_minutes: z.number().int().positive().optional().describe("Default: the device's default"),
        days: z.array(z.enum(WEEKDAYS)).optional().describe("Only to repeat: the weekdays"),
        confirm: CONFIRM,
      },
    },
    guarded("gesher_create_schedule", async (a) => {
      const r = resolve(a.target, "schedules", true);
      const { target: _d, ...rest } = a;
      const defined = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
      return runner.run(r.call.create.tool, { ...r.call.create.args, ...defined });
    }),
  );

  server.registerTool(
    "gesher_delete_schedule",
    {
      title: t("tool.gesher_delete_schedule.title"),
      description: "Delete a stored schedule by its schedule_id (from gesher_list_schedules). May require user confirmation.",
      inputSchema: { target: DEVICE, schedule_id: z.string(), confirm: CONFIRM },
    },
    guarded("gesher_delete_schedule", async (a) => {
      const r = resolve(a.target, "schedules", true);
      return runner.run(r.call.delete.tool, { ...r.call.delete.args, schedule_id: a.schedule_id, confirm: a.confirm });
    }),
  );
}

/** Connector tools fully covered by a shared capability; hidden from the AI by default ("core"). */
export function coveredTools(directory: DirectoryEntry[]): Set<string> {
  return new Set(directory.flatMap((d) => capabilityTools(d.capabilities)));
}
