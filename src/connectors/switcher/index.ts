import { z } from "zod";
import { getJson } from "../../core/http.js";
import { checkBoilerMinutes, findDevice, UserError, type ConnectorFactory, type ToolDef } from "../../core/types.js";

/**
 * Switcher (Israeli brand): water heater (dud shemesh) switches, plugs, Touch.
 *
 * Switcher devices speak a local, community-documented protocol. Instead of
 * re-implementing it, this connector talks to the maintained community bridge
 * `switcher_webapi` (TomerFi, built on aioswitcher), which runs next to the
 * devices on the local network:
 *
 *   docker run -d -p 8000:8000 --name switcher_webapi tomerfi/switcher_webapi:latest
 *
 * Bridge docs: https://switcher-webapi.figenblat.com
 * Device id / IP / login key: discover them with the aioswitcher discovery tool
 * (see docs/connectors/switcher.md).
 */

/** Weekday names as the bridge expects them. */
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** True when HH:MM is still ahead today, in local time. */
export function isLaterToday(hhmm: string, now: Date): boolean {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return h * 60 + m > now.getHours() * 60 + now.getMinutes();
}

/** "06:00" + 45 minutes -> "06:45" (wraps past midnight). */
export function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** Bridge device types for relay-style devices (switcher_webapi v2+). */
const TYPES = ["mini", "plug", "touch", "v2esp", "v2qual", "v4"] as const;

export interface SwitcherDevice {
  /** Your own short id, e.g. "boiler". */
  id: string;
  name: string;
  /** Device model as the bridge names it. */
  type: (typeof TYPES)[number];
  /** Switcher device id (6 hex characters). */
  deviceId: string;
  ip: string;
  /** Login key, only needed by some models (default "00"). */
  key?: string;
  /** "boiler" enables the max-runtime safety limit. */
  role?: "boiler" | "plug" | "other";
}

export interface SwitcherConfig {
  /** URL of the switcher_webapi bridge, e.g. http://192.168.1.10:8000 */
  bridgeUrl: string;
  devices: SwitcherDevice[];
}

export const createSwitcher: ConnectorFactory<SwitcherConfig> = (config, ctx) => {
  const devices = config.devices ?? [];
  const base = config.bridgeUrl.replace(/\/$/, "");

  const url = (endpoint: string, d: SwitcherDevice) => {
    const q = new URLSearchParams({ type: d.type, id: d.deviceId, ip: d.ip });
    if (d.key) q.set("key", d.key);
    return `${base}/switcher/${endpoint}?${q}`;
  };

  const status = async (d: SwitcherDevice) => {
    const s = (await getJson(ctx.fetch, url("get_state", d))) as Record<string, unknown>;
    return {
      device: d.id,
      name: d.name,
      on: s.state === "ON",
      power_w: s.power_consumption ?? null,
      current_a: s.electric_current ?? null,
      time_left: s.time_left ?? null,
      auto_shutdown: s.auto_shutdown ?? null,
    };
  };

  const listSchedules = async (d: SwitcherDevice) => {
    const list = (await getJson(ctx.fetch, url("get_schedules", d))) as Record<string, unknown>[];
    return list.map((x) => ({
      schedule_id: x.schedule_id,
      start_time: x.start_time,
      end_time: x.end_time,
      duration: x.duration ?? null,
      days: x.days ?? [],
      recurring: x.recurring ?? false,
    }));
  };

  return {
    id: "switcher",
    vendor: "Switcher",
    tools: (): ToolDef[] => [
      {
        name: "switcher_list_devices",
        description: "List the configured Switcher devices (water heater switches, plugs) with their role.",
        risk: "read",
        input: {},
        run: async () => devices.map(({ id, name, role }) => ({ id, name, role: role ?? "other" })),
      },
      {
        name: "switcher_get_status",
        description:
          "Read a Switcher device: on/off, live power (W), current (A), time left until auto-off and the auto-shutdown setting.",
        risk: "read",
        input: { device: z.string().optional().describe("Device id from switcher_list_devices. May be omitted when only one device is configured.") },
        run: async (a) => status(findDevice(devices, a.device as string | undefined)),
      },
      {
        name: "switcher_set_power",
        description:
          "Turn a Switcher device on or off. For boilers, the device switches itself off after `minutes` " +
          "(Switcher's own timer); if omitted, the configured maximum is used.",
        risk: "write",
        input: {
          device: z.string().optional().describe("Device id. May be omitted when only one device is configured."),
          on: z.boolean(),
          minutes: z.number().int().positive().optional().describe("Auto-off after N minutes"),
        },
        run: async (a) => {
          const d = findDevice(devices, a.device as string | undefined);
          const on = a.on as boolean;
          let minutes = a.minutes as number | undefined;
          if (on && d.role === "boiler") minutes = checkBoilerMinutes(ctx.limits, minutes);
          await getJson(ctx.fetch, url(on ? "turn_on" : "turn_off", d), {
            method: "POST",
            headers: { "content-type": "application/json" },
            ...(on && minutes ? { body: JSON.stringify({ minutes }) } : {}),
          });
          return { ...(await status(d)), auto_off_minutes: on ? minutes ?? null : null };
        },
      },
      {
        name: "switcher_list_schedules",
        description:
          "List the schedules stored on a Switcher device (they run on the device itself, even when this server is off): " +
          "id, start and end time (device local time), days (empty = one time), recurring.",
        risk: "read",
        input: { device: z.string().optional().describe("Device id. May be omitted when only one device is configured.") },
        run: async (a) => listSchedules(findDevice(devices, a.device as string | undefined)),
      },
      {
        name: "switcher_create_schedule",
        description:
          "Store a schedule on the Switcher device: switch on at `start` (HH:MM, local time) for `duration_minutes`. " +
          "Without `days` it runs once, TODAY only, so `start` must be later than now. " +
          "For another day (e.g. 'tomorrow at 06:00'), pass that weekday in `days`: it then repeats weekly, " +
          "so tell the user and offer to delete it afterwards with switcher_delete_schedule. " +
          "A device has a limited number of schedule slots (about 8).",
        risk: "write",
        input: {
          device: z.string().optional().describe("Device id. May be omitted when only one device is configured."),
          start: z.string().regex(HHMM).describe("Start time, 24h HH:MM, e.g. 06:00"),
          duration_minutes: z.number().int().positive().describe("How long to stay on"),
          days: z.array(z.enum(DAYS)).optional().describe("Repeat on these weekdays; omit for one time today"),
        },
        run: async (a) => {
          const d = findDevice(devices, a.device as string | undefined);
          let minutes = a.duration_minutes as number;
          if (d.role === "boiler") minutes = checkBoilerMinutes(ctx.limits, minutes);
          if (minutes >= 1440) throw new UserError("error.duration_too_long", { max: 1439 });
          const start = a.start as string;
          const stop = addMinutes(start, minutes);
          const days = (a.days as string[] | undefined) ?? [];
          // The Switcher library turns HH:MM into a timestamp for TODAY's date: a one-time schedule
          // for a time that has passed is silently dropped by the device. Refuse it clearly instead.
          const now = ctx.now();
          if (days.length === 0 && !isLaterToday(start, now)) {
            // getDay(): 0 = Sunday … 6 = Saturday; DAYS starts on Monday, so DAYS[getDay()] is tomorrow.
            throw new UserError("error.schedule_time_passed", { start, tomorrow: DAYS[now.getDay()]! });
          }
          await getJson(ctx.fetch, url("create_schedule", d), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ start, stop, days }),
          });
          // The bridge answers {} whether or not the device stored it: read the list back to be sure.
          const saved = (await listSchedules(d)).find((x) => x.start_time === start && x.end_time === stop);
          if (!saved) throw new UserError("error.schedule_not_confirmed", { start, stop });
          return { device: d.id, ...saved, duration_minutes: minutes, one_time: days.length === 0 };
        },
      },
      {
        name: "switcher_delete_schedule",
        description: "Delete a schedule from the Switcher device, by its id from switcher_list_schedules.",
        risk: "write",
        input: {
          device: z.string().optional().describe("Device id. May be omitted when only one device is configured."),
          schedule_id: z.string().describe("Schedule id from switcher_list_schedules"),
        },
        run: async (a) => {
          const d = findDevice(devices, a.device as string | undefined);
          await getJson(ctx.fetch, url("delete_schedule", d), {
            method: "DELETE",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ schedule: a.schedule_id }),
          });
          if ((await listSchedules(d)).some((x) => x.schedule_id === a.schedule_id)) {
            throw new UserError("error.schedule_not_deleted", { id: String(a.schedule_id) });
          }
          return { device: d.id, deleted: a.schedule_id };
        },
      },
    ],
  };
};
