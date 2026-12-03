import { z } from "zod";
import { getJson } from "../../core/http.js";
import { checkBoilerMinutes, findDevice, naming, type ConnectorFactory, type DeviceNaming, type ToolDef } from "../../core/types.js";

/**
 * Shelly Gen2+ devices (Plus / Pro / Gen3) over the LOCAL network.
 * API: Gen2 RPC over HTTP, e.g. http://<ip>/rpc/Switch.GetStatus?id=0
 * Docs: https://shelly-api-docs.shelly.cloud/gen2/
 *
 * Very common in Israel for the water boiler (dud shemesh) on a Shelly Pro / 1PM relay.
 */

export interface ShellyDevice extends DeviceNaming {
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

  const find = (id: string | undefined, opts: { action?: boolean } = {}) => findDevice(devices, id, opts);

  const status = async (d: ShellyDevice) => {
    const s = (await getJson(
      ctx.fetch,
      `http://${d.host}/rpc/Switch.GetStatus?id=${d.channel ?? 0}`,
    )) as Record<string, unknown>;
    return {
      device: d.id,
      name: d.name,
      on: s.output,
      state_source: "measured",
      power_w: s.apower,
      voltage_v: s.voltage,
      temperature_c: (s.temperature as { tC?: number } | undefined)?.tC,
      energy_total_wh: (s.aenergy as { total?: number } | undefined)?.total,
    };
  };

  return {
    id: "shelly",
    vendor: "Shelly (Allterco)",
    devices: () =>
      devices.map((d) => ({
        ...naming(d),
        kind: d.role === "boiler" ? "water_heater" : d.role ?? "switch",
        connector: "shelly",
        capabilities: {
          status: { tool: "shelly_get_status", args: { device: d.id } },
          power: { tool: "shelly_set_switch", args: { device: d.id } },
        },
      })),
    tools: (): ToolDef[] => [
      {
        name: "shelly_list_devices",
        description: "List the configured Shelly relays (boiler, lights, pumps) with their role.",
        risk: "read",
        input: {},
        run: async () => devices.map((d) => ({ ...naming(d), role: d.role ?? "other" })),
      },
      {
        name: "shelly_get_status",
        description: "Read on/off state, live power (W), voltage and total energy of a Shelly relay.",
        risk: "read",
        input: { device: z.string().optional().describe("Device id from shelly_list_devices. May be omitted when only one device is configured.") },
        run: async (a) => status(find(a.device as string | undefined)),
      },
      {
        name: "shelly_set_switch",
        description:
          "Turn a Shelly relay on or off. For boilers, `minutes` is required when turning on " +
          "and the relay switches itself off automatically after that time (hardware timer).",
        risk: "write",
        input: {
          device: z.string().optional().describe("Device id."),
          on: z.boolean(),
          minutes: z.number().int().positive().optional().describe("Auto-off after N minutes"),
        },
        run: async (a) => {
          const d = find(a.device as string | undefined, { action: true });
          const on = a.on as boolean;
          let minutes = a.minutes as number | undefined;
          if (d.role === "boiler" && on) minutes = checkBoilerMinutes(ctx.limits, minutes);
          const timer = on && minutes ? `&toggle_after=${minutes * 60}` : "";
          await getJson(ctx.fetch, `http://${d.host}/rpc/Switch.Set?id=${d.channel ?? 0}&on=${on}${timer}`);
          return { ...(await status(d)), auto_off_minutes: on ? minutes ?? null : null };
        },
      },
    ],
  };
};
