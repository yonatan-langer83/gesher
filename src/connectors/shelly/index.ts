import { z } from "zod";
import { getJson } from "../../core/http.js";
import { SafetyError, type ConnectorFactory, type ToolDef } from "../../core/types.js";

/**
 * Shelly Gen2+ devices (Plus / Pro / Gen3) over the LOCAL network.
 * API: Gen2 RPC over HTTP, e.g. http://<ip>/rpc/Switch.GetStatus?id=0
 * Docs: https://shelly-api-docs.shelly.cloud/gen2/
 *
 * Very common in Israel for the water boiler (dud shemesh) on a Shelly Pro / 1PM relay.
 */

export interface ShellyDevice {
  /** Your own short id, e.g. "boiler". */
  id: string;
  name: string;
  /** IP or hostname on the local network. */
  host: string;
  /** Switch channel, usually 0. */
  channel?: number;
  /** "boiler" enables the max-runtime safety limit. */
  role?: "boiler" | "light" | "pump" | "other";
}

export interface ShellyConfig {
  devices: ShellyDevice[];
}

export const createShelly: ConnectorFactory<ShellyConfig> = (config, ctx) => {
  const devices = config.devices ?? [];

  const find = (id: string): ShellyDevice => {
    const d = devices.find((x) => x.id === id);
    if (!d) throw new Error(`Unknown Shelly device "${id}". Known: ${devices.map((x) => x.id).join(", ")}`);
    return d;
  };

  const status = async (d: ShellyDevice) => {
    const s = (await getJson(
      ctx.fetch,
      `http://${d.host}/rpc/Switch.GetStatus?id=${d.channel ?? 0}`,
    )) as Record<string, unknown>;
    return {
      device: d.id,
      name: d.name,
      on: s.output,
      power_w: s.apower,
      voltage_v: s.voltage,
      temperature_c: (s.temperature as { tC?: number } | undefined)?.tC,
      energy_total_wh: (s.aenergy as { total?: number } | undefined)?.total,
    };
  };

  return {
    id: "shelly",
    vendor: "Shelly (Allterco)",
    tools: (): ToolDef[] => [
      {
        name: "shelly_list_devices",
        title: "List Shelly devices",
        description: "List the configured Shelly relays (boiler, lights, pumps) with their role.",
        risk: "read",
        input: {},
        run: async () => devices.map(({ id, name, role }) => ({ id, name, role: role ?? "other" })),
      },
      {
        name: "shelly_get_status",
        title: "Get Shelly relay status",
        description: "Read on/off state, live power (W), voltage and total energy of a Shelly relay.",
        risk: "read",
        input: { device: z.string().describe("Device id from shelly_list_devices") },
        run: async (a) => status(find(a.device as string)),
      },
      {
        name: "shelly_set_switch",
        title: "Switch a Shelly relay on or off",
        description:
          "Turn a Shelly relay on or off. For boilers, `minutes` is required when turning on " +
          "and the relay switches itself off automatically after that time (hardware timer).",
        risk: "write",
        input: {
          device: z.string(),
          on: z.boolean(),
          minutes: z.number().int().positive().optional().describe("Auto-off after N minutes"),
        },
        run: async (a) => {
          const d = find(a.device as string);
          const on = a.on as boolean;
          let minutes = a.minutes as number | undefined;
          if (d.role === "boiler" && on) {
            if (!minutes) minutes = ctx.limits.boilerMaxMinutes;
            if (minutes > ctx.limits.boilerMaxMinutes) {
              throw new SafetyError(
                `Boiler runtime ${minutes} min exceeds the safety limit of ${ctx.limits.boilerMaxMinutes} min.`,
              );
            }
          }
          const timer = on && minutes ? `&toggle_after=${minutes * 60}` : "";
          await getJson(ctx.fetch, `http://${d.host}/rpc/Switch.Set?id=${d.channel ?? 0}&on=${on}${timer}`);
          return { ...(await status(d)), auto_off_minutes: on ? minutes ?? null : null };
        },
      },
    ],
  };
};
