import { z } from "zod";
import { getJson } from "../../core/http.js";
import { naming, normalizeName, requireExplicitPower, SafetyError, UserError, type DeviceNaming, type ConnectorFactory, type ToolDef } from "../../core/types.js";

/**
 * Sensibo AC controllers (Israeli company), via the official cloud API v2.
 * Docs: https://sensibo.github.io/
 * Get an API key at https://home.sensibo.com/me/api
 */

export interface SensiboConfig {
  apiKey: string;
  baseUrl?: string;
  /** Optional names and places per AC; `id` is the Sensibo pod id (from sensibo_list_acs). */
  devices?: DeviceNaming[];
}

const MODES = ["cool", "heat", "fan", "dry", "auto"] as const;

export const createSensibo: ConnectorFactory<SensiboConfig> = (config, ctx) => {
  const base = config.baseUrl ?? "https://home.sensibo.com/api/v2";
  const url = (path: string, query = "") =>
    `${base}${path}?apiKey=${encodeURIComponent(config.apiKey)}${query}`;

  type Pod = { id: string; room?: { name?: string }; acState?: Record<string, unknown>; measurements?: Record<string, unknown> };

  const listPods = async () => {
    const res = (await getJson(ctx.fetch, url("/users/me/pods", "&fields=id,room,acState,measurements"))) as {
      result: Pod[];
    };
    return res.result;
  };

  return {
    id: "sensibo",
    vendor: "Sensibo",
    devices: () =>
      (config.devices ?? []).map((d) => ({
        ...naming(d),
        kind: "ac",
        connector: "sensibo",
        capabilities: {
          status: { tool: "sensibo_list_acs", args: {}, pick: d.id },
          power: { tool: "sensibo_set_ac", args: { id: d.id } },
          climate: { tool: "sensibo_set_ac", args: { id: d.id } },
        },
      })),
    tools: (): ToolDef[] => [
      {
        name: "sensibo_list_acs",
        description:
          "List all Sensibo-controlled ACs with room name, AC state, room temperature and humidity (measured). " +
          "state_source is 'assumed': Sensibo controls the AC by infrared, so the AC state is what Sensibo last sent.",
        risk: "read",
        input: {},
        run: async () =>
          (await listPods()).map((p) => ({
            id: p.id,
            room: p.room?.name,
            ...(() => {
              const n = (config.devices ?? []).find((d) => d.id === p.id);
              return n ? { name: n.name, site: n.site ?? null, place: n.room ?? null, aliases: n.aliases ?? [] } : {};
            })(),
            ac: p.acState,
            state_source: "assumed",
            room_temperature_c: p.measurements?.temperature,
            humidity_pct: p.measurements?.humidity,
          })),
      },
      {
        name: "sensibo_set_ac",
        description:
          "Turn an AC on/off or change mode, target temperature (°C) or fan level. " +
          "`on` is REQUIRED with every change (infrared sends the full state; Sensibo cannot see the AC's real state). " +
          "'Set the AC to 22' means on: true, target 22. If unclear, ask the user. Other fields you don't pass keep their value.",
        risk: "write",
        input: {
          id: z.string().optional().describe("AC id, name or alias (see gesher_list_devices / sensibo_list_acs). May be omitted when there is only one AC."),
          on: z.boolean().optional(),
          mode: z.enum(MODES).optional(),
          target_temperature_c: z.number().int().optional(),
          fan_level: z.string().optional().describe("e.g. low, medium, high, auto"),
        },
        run: async (a) => {
          const t = a.target_temperature_c as number | undefined;
          if (t !== undefined && (t < ctx.limits.acMinTempC || t > ctx.limits.acMaxTempC)) {
            throw new SafetyError("safety.ac_range", { temp: t, min: ctx.limits.acMinTempC, max: ctx.limits.acMaxTempC });
          }
          requireExplicitPower(a, ["mode", "target_temperature_c", "fan_level"]);
          const pods = await listPods();
          if (a.id === undefined && pods.length !== 1) {
            throw new UserError("error.device_required", { known: pods.map((p) => p.id).join(", ") });
          }
          const named = (config.devices ?? []).find(
            (d) => a.id !== undefined && [d.name, ...(d.aliases ?? [])].some((n) => normalizeName(n) === normalizeName(String(a.id))),
          );
          const podId = named?.id ?? (a.id as string | undefined);
          const pod = podId === undefined ? pods[0] : pods.find((p) => p.id === podId);
          if (!pod) throw new UserError("error.unknown_device_lookup", { device: String(a.id), tool: "sensibo_list_acs" });
          const acState = {
            ...pod.acState,
            ...(a.on !== undefined && { on: a.on }),
            ...(a.mode !== undefined && { mode: a.mode }),
            ...(t !== undefined && { targetTemperature: t, temperatureUnit: "C" }),
            ...(a.fan_level !== undefined && { fanLevel: a.fan_level }),
          };
          const res = await getJson(ctx.fetch, url(`/pods/${encodeURIComponent(pod.id)}/acStates`), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ acState }),
          });
          return { id: pod.id, room: pod.room?.name, requested: acState, result: res };
        },
      },
    ],
  };
};
