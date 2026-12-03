import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { getJson, UnreachableError } from "../../core/http.js";
import { checkBoilerMinutes, findDevice, naming, requireExplicitPower, SafetyError, UserError, type ConnectorFactory, type DeviceNaming, type ToolDef } from "../../core/types.js";

/**
 * Switcher (Israeli brand): water heater (dud shemesh) switches, plugs, Touch.
 *
 * Switcher devices speak a local, community-documented protocol. Instead of
 * re-implementing it, this connector talks to the maintained community bridge
 * `switcher_webapi` (TomerFi, built on aioswitcher), which runs next to the
 * devices on the local network. See docs/connectors/switcher.md.
 *
 * Schedules: the library builds a schedule from HH:MM + TODAY's date, so the
 * device can only store a true one-time schedule for later today. For a
 * one-time request on another day, Gesher stores a weekday schedule and
 * deletes it automatically after it has run (see "one-time cleanup" below).
 */

/** Weekday names as the bridge expects them. Index 0 = Monday. */
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
type Day = (typeof DAYS)[number];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Default "on" time when none is given, unless the device config says otherwise. */
export const DEFAULT_MINUTES = 45;

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return h * 60 + m;
};

/** True when HH:MM is still ahead today, in local time. */
export function isLaterToday(hhmm: string, now: Date): boolean {
  return toMinutes(hhmm) > now.getHours() * 60 + now.getMinutes();
}

/** "06:00" + 45 minutes -> "06:45" (wraps past midnight). */
export function addMinutes(hhmm: string, minutes: number): string {
  const total = (((toMinutes(hhmm) + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** Bridge device types: relay-style devices, plus "breeze" (AC controller over infrared). */
const TYPES = ["mini", "plug", "touch", "v2esp", "v2qual", "v4", "breeze"] as const;
const AC_MODES = ["auto", "dry", "fan", "cool", "heat"] as const;
const FAN_LEVELS = ["low", "medium", "high", "auto"] as const;
/** Target temperature used when turning an AC on and the stored target is unusable (e.g. 0). */
export const DEFAULT_AC_TEMP_C = 24;

export interface SwitcherDevice extends DeviceNaming {
  /** Device model as the bridge names it. */
  type: (typeof TYPES)[number];
  /** Switcher device id (6 hex characters). */
  deviceId: string;
  ip: string;
  /** Login key, only needed by some models (default "00"). */
  key?: string;
  /** "boiler" enables the max-runtime safety limit. */
  role?: "boiler" | "plug" | "other";
  /** Minutes to stay on when no duration is given (default 45). */
  defaultMinutes?: number;
  /** Breeze only: the infrared remote profile, e.g. "ELEC7014" (read from the device if omitted). */
  remoteId?: string;
  /** Breeze only: target °C when turning on without a usable target (default 24). */
  defaultTempC?: number;
}

export interface SwitcherConfig {
  /** URL of the switcher_webapi bridge, e.g. http://192.168.1.10:8000 */
  bridgeUrl: string;
  devices: SwitcherDevice[];
}

/** A weekday schedule that was meant to run once; deleted after `deleteAfter`. */
interface PendingOneTime {
  device: string;
  scheduleId: string;
  start: string;
  stop: string;
  day: Day;
  /** ISO time after which the schedule has run and can be removed. */
  deleteAfter: string;
}

const kindOf = (d: SwitcherDevice) =>
  d.type === "breeze" ? "ac" : d.role === "boiler" ? "water_heater" : d.role === "plug" || d.type === "plug" ? "plug" : "switch";

export const createSwitcher: ConnectorFactory<SwitcherConfig> = (config, ctx) => {
  const all = config.devices ?? [];
  /** On/off devices (water heaters, plugs). Relay tools only see these. */
  const devices = all.filter((d) => d.type !== "breeze");
  /** Switcher Breeze AC controllers. AC tools only see these. */
  const acs = all.filter((d) => d.type === "breeze");
  const base = config.bridgeUrl.replace(/\/$/, "");

  const url = (endpoint: string, d: SwitcherDevice) => {
    const q = new URLSearchParams({ type: d.type, id: d.deviceId, ip: d.ip });
    if (d.key) q.set("key", d.key);
    return `${base}/switcher/${endpoint}?${q}`;
  };

  /** Every call to the bridge: a bridge that doesn't answer gets a Switcher-specific hint. */
  const bridgeJson = (u: string, init?: RequestInit) =>
    getJson(ctx.fetch, u, init).catch((e: unknown) => {
      if (e instanceof UnreachableError) throw new UserError("error.switcher_bridge_unreachable", { host: e.host });
      throw e;
    });

  const status = async (d: SwitcherDevice) => {
    const s = (await bridgeJson(url("get_state", d))) as Record<string, unknown>;
    return {
      device: d.id,
      name: d.name,
      on: s.state === "ON",
      state_source: "measured",
      power_w: s.power_consumption ?? null,
      current_a: s.electric_current ?? null,
      time_left: s.time_left ?? null,
      auto_shutdown: s.auto_shutdown ?? null,
    };
  };

  const lower = (v: unknown) => (typeof v === "string" ? v.toLowerCase() : v ?? null);
  const acStatus = async (d: SwitcherDevice) => {
    const s = (await bridgeJson(url("get_breeze_state", d))) as Record<string, unknown>;
    return {
      device: d.id,
      name: d.name,
      on: s.state === "ON",
      state_source: "assumed",
      mode: lower(s.mode),
      room_temperature_c: s.temperature ?? null,
      target_temperature_c: s.target_temperature ?? null,
      fan_level: lower(s.fan_level),
      swing: s.swing === "ON",
      remote: (s.remote_id as string | undefined) ?? null,
    };
  };

  const listSchedules = async (d: SwitcherDevice) => {
    const list = (await bridgeJson(url("get_schedules", d))) as Record<string, unknown>[];
    return list.map((x) => ({
      schedule_id: String(x.schedule_id),
      start_time: x.start_time as string,
      end_time: x.end_time as string,
      duration: x.duration ?? null,
      days: (x.days as string[] | undefined) ?? [],
      recurring: Boolean(x.recurring),
    }));
  };

  const deleteSchedule = async (d: SwitcherDevice, scheduleId: string) => {
    await bridgeJson(url("delete_schedule", d), {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ schedule: scheduleId }),
    });
    if ((await listSchedules(d)).some((x) => x.schedule_id === scheduleId)) {
      throw new UserError("error.schedule_not_deleted", { id: scheduleId });
    }
  };

  /**
   * Duration in minutes: asked > device default > 45. For "turn on now" on a non-boiler
   * without any default, no timer is sent (plugs may stay on).
   */
  function minutesFor(d: SwitcherDevice, asked: number | undefined): number;
  function minutesFor(d: SwitcherDevice, asked: number | undefined, optional: true): number | undefined;
  function minutesFor(d: SwitcherDevice, asked: number | undefined, optional = false): number | undefined {
    const fallback = optional && d.role !== "boiler" ? undefined : DEFAULT_MINUTES;
    let m = asked ?? d.defaultMinutes ?? fallback;
    if (m === undefined) return undefined;
    if (d.role === "boiler") m = checkBoilerMinutes(ctx.limits, m);
    if (m >= 1440) throw new UserError("error.duration_too_long", { max: 1439 });
    return m;
  }

  // ---- one-time cleanup: a small JSON file in the data directory ----------
  const isSame = (x: { schedule_id: string; start_time: string; end_time: string; days: string[] }, p: PendingOneTime) =>
    x.schedule_id === p.scheduleId &&
    x.start_time === p.start &&
    x.end_time === p.stop &&
    x.days.map((d) => d.toUpperCase()).includes(p.day.toUpperCase());

  const pendingFile = join(ctx.dataDir, "switcher-one-time.json");
  const readPending = (): PendingOneTime[] => {
    try {
      return JSON.parse(readFileSync(pendingFile, "utf8")) as PendingOneTime[];
    } catch {
      return [];
    }
  };
  const writePending = (list: PendingOneTime[]) => {
    mkdirSync(ctx.dataDir, { recursive: true });
    writeFileSync(pendingFile, JSON.stringify(list, null, 2));
  };

  /** Delete one-time schedules that have already run. Failures stay pending for the next try. */
  const cleanup = async () => {
    const pending = readPending();
    if (pending.length === 0) return;
    const keep: PendingOneTime[] = [];
    for (const p of pending) {
      const d = devices.find((x) => x.id === p.device);
      if (!d) continue; // device removed from config: forget it
      if (new Date(p.deleteAfter) > ctx.now()) {
        keep.push(p);
        continue;
      }
      try {
        const list = await listSchedules(d);
        // Delete only the schedule Gesher created: same id AND same times AND same day.
        // Ids are reused by the device, e.g. after a schedule was deleted in the Switcher app.
        if (list.some((x) => isSame(x, p))) await deleteSchedule(d, p.scheduleId);
      } catch {
        keep.push(p);
      }
    }
    writePending(keep);
  };

  /** Forget notes whose schedule is no longer on the device (deleted in the app, or replaced). */
  const forgetMissing = (d: SwitcherDevice, list: Awaited<ReturnType<typeof listSchedules>>) => {
    const pending = readPending();
    const kept = pending.filter((p) => p.device !== d.id || list.some((x) => isSame(x, p)));
    if (kept.length !== pending.length) writePending(kept);
  };

  /** While this process runs, also clean up right after a one-time schedule ends. */
  const timers: ReturnType<typeof setTimeout>[] = [];
  const armTimer = (p: PendingOneTime) => {
    const ms = new Date(p.deleteAfter).getTime() - ctx.now().getTime() + 30_000;
    if (ms > 0 && ms < 2 ** 31) {
      const t = setTimeout(() => void cleanup().catch(() => {}), ms);
      t.unref?.();
      timers.push(t);
    }
  };
  if (ctx.background) {
    void cleanup().catch(() => {});
    readPending().forEach(armTimer);
  }

  /** Every Switcher tool first removes finished one-time schedules. */
  const withCleanup = (tool: ToolDef): ToolDef => ({
    ...tool,
    run: async (a) => {
      await cleanup().catch(() => {});
      return tool.run(a);
    },
  });

  const tools: ToolDef[] = [
    {
      name: "switcher_list_devices",
      description: "List the configured Switcher devices: water heater switches and plugs (role), and air conditioners (kind: ac).",
      risk: "read",
      input: {},
      run: async () => all.map((d) => ({ ...naming(d), kind: kindOf(d), ...(d.type !== "breeze" && { role: d.role ?? "other" }) })),
    },
    {
      name: "switcher_get_status",
      description:
        "Read a Switcher device: on/off, live power (W), current (A), time left until auto-off and the auto-shutdown setting.",
      risk: "read",
      input: {
        device: z.string().optional().describe("Device id, name or alias (see gesher_list_devices). May be omitted when only one device is configured."),
      },
      run: async (a) => status(findDevice(devices, a.device as string | undefined)),
    },
    {
      name: "switcher_set_power",
      description:
        "Turn a Switcher device on now, or off. When turning on, the device switches itself off after `minutes` " +
        "(Switcher's own timer); if omitted, the device's default duration is used (45 minutes for water heaters).",
      risk: "write",
      input: {
        device: z.string().optional().describe("Device id, name or alias. May be omitted when only one device is configured."),
        on: z.boolean(),
        minutes: z.number().int().positive().optional().describe("Auto-off after N minutes (default: device default)"),
      },
      run: async (a) => {
        const d = findDevice(devices, a.device as string | undefined);
        const on = a.on as boolean;
        const minutes = on ? minutesFor(d, a.minutes as number | undefined, true) : undefined;
        await bridgeJson(url(on ? "turn_on" : "turn_off", d), {
          method: "POST",
          headers: { "content-type": "application/json" },
          ...(on && minutes ? { body: JSON.stringify({ minutes }) } : {}),
        });
        return { ...(await status(d)), auto_off_minutes: minutes ?? null };
      },
    },
    {
      name: "switcher_list_schedules",
      description:
        "List the schedules stored on a Switcher device (they run on the device itself, even when this server is off): " +
        "id, start and end time (local time), days, recurring, and whether Gesher will delete it after it runs once.",
      risk: "read",
      input: { device: z.string().optional().describe("Device id, name or alias. May be omitted when only one device is configured.") },
      run: async (a) => {
        const d = findDevice(devices, a.device as string | undefined);
        const list = await listSchedules(d);
        forgetMissing(d, list);
        const pending = readPending().filter((p) => p.device === d.id);
        return list.map((x) => ({ ...x, one_time: !x.recurring || pending.some((p) => isSame(x, p)) }));
      },
    },
    {
      name: "switcher_create_schedule",
      description:
        "Schedule a Switcher device to switch on at `start` (HH:MM, local time) for `duration_minutes` (default: the device default, " +
        "usually 45). By DEFAULT it runs ONCE: later today if `start` is still ahead, otherwise tomorrow. " +
        "Pass `days` ONLY when the user asks for a repeat (e.g. 'every Thursday', 'every day'). " +
        "Technical note to tell the user for a one-time schedule on another day: the device stores it as a weekly schedule and " +
        "Gesher deletes it automatically after it has run (if Claude/Gesher is not running for a week, it may run once more). " +
        "A device has a limited number of schedule slots (about 8).",
      risk: "write",
      input: {
        device: z.string().optional().describe("Device id, name or alias. May be omitted when only one device is configured."),
        start: z.string().regex(HHMM).describe("Start time, 24h HH:MM, e.g. 06:00"),
        duration_minutes: z.number().int().positive().optional().describe("How long to stay on (default: device default)"),
        days: z.array(z.enum(DAYS)).optional().describe("Only for repeating schedules: the weekdays to repeat on"),
      },
      run: async (a) => {
        const d = findDevice(devices, a.device as string | undefined);
        const minutes = minutesFor(d, a.duration_minutes as number | undefined);
        const start = a.start as string;
        const stop = addMinutes(start, minutes);
        const repeatDays = (a.days as Day[] | undefined) ?? [];
        const now = ctx.now();
        const today = repeatDays.length === 0 && isLaterToday(start, now);
        // getDay(): 0 = Sunday … 6 = Saturday; DAYS starts on Monday, so DAYS[getDay()] is tomorrow.
        const tomorrow = DAYS[now.getDay()]!;
        const sendDays: Day[] = repeatDays.length > 0 ? repeatDays : today ? [] : [tomorrow];

        const before = new Set((await listSchedules(d)).map((x) => x.schedule_id));
        await bridgeJson(url("create_schedule", d), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ start, stop, days: sendDays }),
        });
        // The bridge answers {} whether or not the device stored it: read the list back to be sure.
        const after = await listSchedules(d);
        const saved =
          after.find((x) => !before.has(x.schedule_id) && x.start_time === start && x.end_time === stop) ??
          after.find((x) => x.start_time === start && x.end_time === stop);
        if (!saved) throw new UserError("error.schedule_not_confirmed", { start, stop });
        forgetMissing(d, after);

        if (repeatDays.length > 0) {
          return { device: d.id, ...saved, duration_minutes: minutes, repeats: repeatDays };
        }
        if (today) {
          return { device: d.id, ...saved, duration_minutes: minutes, runs: `today ${start}–${stop}`, one_time: true };
        }
        // One-time on another day: remember it and delete it after it has run.
        const run = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
        const deleteAfter = new Date(run.getTime() + (toMinutes(start) + minutes) * 60_000);
        const p: PendingOneTime = { device: d.id, scheduleId: saved.schedule_id, start, stop, day: tomorrow, deleteAfter: deleteAfter.toISOString() };
        writePending([...readPending(), p]);
        armTimer(p);
        return {
          device: d.id,
          ...saved,
          duration_minutes: minutes,
          runs: `tomorrow (${tomorrow}) ${start}–${stop}`,
          one_time: true,
          auto_delete_after: deleteAfter.toISOString(),
          note: "Stored on the device as a weekly schedule; Gesher deletes it automatically after it has run.",
        };
      },
    },
    {
      name: "switcher_delete_schedule",
      description: "Delete a schedule from the Switcher device, by its id from switcher_list_schedules.",
      risk: "write",
      input: {
        device: z.string().optional().describe("Device id, name or alias. May be omitted when only one device is configured."),
        schedule_id: z.string().describe("Schedule id from switcher_list_schedules"),
      },
      run: async (a) => {
        const d = findDevice(devices, a.device as string | undefined);
        const id = String(a.schedule_id);
        await deleteSchedule(d, id);
        writePending(readPending().filter((p) => !(p.device === d.id && p.scheduleId === id)));
        return { device: d.id, deleted: id };
      },
    },
    {
      name: "switcher_ac_get_status",
      description:
        "Read a Switcher Breeze air conditioner: on/off, mode, room temperature (°C, measured), target temperature (°C), fan level, swing. " +
        "state_source is 'assumed': on/off and settings are what the Breeze last sent by infrared; it cannot see a change made with " +
        "the AC's own remote. Say 'according to the last command' rather than stating it as fact.",
      risk: "read",
      input: { device: z.string().optional().describe("AC id, name or alias (see gesher_list_devices). May be omitted when only one AC is configured.") },
      run: async (a) => acStatus(findDevice(acs, a.device as string | undefined)),
    },
    {
      name: "switcher_ac_set",
      description:
        "Control a Switcher Breeze air conditioner: on/off, mode, target temperature (°C), fan level, swing. " +
        "`on` is REQUIRED with every change: infrared sends the full state, and the Breeze cannot see the AC's real state, so " +
        "a change without an explicit on/off could switch the AC. 'Set the AC to 22' means on: true, target 22. If unclear, ask the user. " +
        "When turning on without a target temperature, the current target is kept, or the device default (usually 24 °C) if it is unusable.",
      risk: "write",
      input: {
        device: z.string().optional().describe("AC id, name or alias. May be omitted when only one AC is configured."),
        on: z.boolean().optional(),
        mode: z.enum(AC_MODES).optional(),
        target_temperature_c: z.number().int().optional(),
        fan_level: z.enum(FAN_LEVELS).optional(),
        swing: z.boolean().optional(),
      },
      run: async (a) => {
        const d = findDevice(acs, a.device as string | undefined);
        const inRange = (t: number) => t >= ctx.limits.acMinTempC && t <= ctx.limits.acMaxTempC;
        let target = a.target_temperature_c as number | undefined;
        if (target !== undefined && !inRange(target)) {
          throw new SafetyError("safety.ac_range", { temp: target, min: ctx.limits.acMinTempC, max: ctx.limits.acMaxTempC });
        }
        requireExplicitPower(a, ["mode", "target_temperature_c", "fan_level", "swing"]);
        const current = await acStatus(d);
        // The library fills missing fields from the device; a stored target of 0 would become the
        // remote's minimum (e.g. 16 °C). Never let that happen when turning on.
        if (target === undefined && a.on === true && !inRange(Number(current.target_temperature_c))) {
          target = d.defaultTempC ?? DEFAULT_AC_TEMP_C;
        }
        const remoteId = d.remoteId ?? current.remote;
        if (!remoteId) throw new UserError("error.ac_no_remote", { device: d.id });
        const body: Record<string, unknown> = { remote_id: remoteId, device_state: a.on ? "on" : "off" };
        if (a.mode !== undefined) body.thermostat_mode = a.mode;
        if (target !== undefined) body.target_temp = target;
        if (a.fan_level !== undefined) body.fan_level = a.fan_level;
        if (a.swing !== undefined) body.thermostat_swing = a.swing ? "on" : "off";
        await bridgeJson(url("control_breeze_device", d), {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        return { ...(await acStatus(d)), sent: body };
      },
    },
  ];

  return {
    id: "switcher",
    vendor: "Switcher",
    tools: () => tools.map(withCleanup),
    devices: () =>
      all.map((d) => {
        const ac = d.type === "breeze";
        return {
          ...naming(d),
          kind: kindOf(d),
          connector: "switcher",
          capabilities: ac
            ? {
                status: { tool: "switcher_ac_get_status", args: { device: d.id } },
                power: { tool: "switcher_ac_set", args: { device: d.id } },
                climate: { tool: "switcher_ac_set", args: { device: d.id } },
              }
            : {
                status: { tool: "switcher_get_status", args: { device: d.id } },
                power: { tool: "switcher_set_power", args: { device: d.id } },
                schedules: {
                  tool: "switcher_list_schedules",
                  args: { device: d.id },
                  create: { tool: "switcher_create_schedule", args: { device: d.id } },
                  delete: { tool: "switcher_delete_schedule", args: { device: d.id } },
                },
              },
        };
      }),
  };
};
