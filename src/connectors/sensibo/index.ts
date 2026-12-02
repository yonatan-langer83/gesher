import { z } from "zod";
import { getJson } from "../../core/http.js";
import { SafetyError, type ConnectorFactory, type ToolDef } from "../../core/types.js";

/**
 * Sensibo AC controllers (Israeli company), via the official cloud API v2.
 * Docs: https://sensibo.github.io/
 * Get an API key at https://home.sensibo.com/me/api
 */

export interface SensiboConfig {
  apiKey: string;
  baseUrl?: string;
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
    tools: (): ToolDef[] => [
      {
        name: "sensibo_list_acs",
        title: "List air conditioners",
        description: "List all Sensibo-controlled ACs with room name, current AC state, room temperature and humidity.",
        risk: "read",
        input: {},
        run: async () =>
          (await listPods()).map((p) => ({
            id: p.id,
            room: p.room?.name,
            ac: p.acState,
            room_temperature_c: p.measurements?.temperature,
            humidity_pct: p.measurements?.humidity,
          })),
      },
      {
        name: "sensibo_set_ac",
        title: "Change an air conditioner",
        description:
          "Turn an AC on/off or change mode, target temperature (°C) or fan level. " +
          "Only the fields you pass are changed; the rest keep their current value.",
        risk: "write",
        input: {
          id: z.string().describe("AC id from sensibo_list_acs"),
          on: z.boolean().optional(),
          mode: z.enum(MODES).optional(),
          target_temperature_c: z.number().int().optional(),
          fan_level: z.string().optional().describe("e.g. low, medium, high, auto"),
        },
        run: async (a) => {
          const t = a.target_temperature_c as number | undefined;
          if (t !== undefined && (t < ctx.limits.acMinTempC || t > ctx.limits.acMaxTempC)) {
            throw new SafetyError(
              `Target ${t}°C is outside the allowed range ${ctx.limits.acMinTempC}–${ctx.limits.acMaxTempC}°C.`,
            );
          }
          const pod = (await listPods()).find((p) => p.id === a.id);
          if (!pod) throw new Error(`Unknown Sensibo AC "${a.id}".`);
          const acState = {
            ...pod.acState,
            ...(a.on !== undefined && { on: a.on }),
            ...(a.mode !== undefined && { mode: a.mode }),
            ...(t !== undefined && { targetTemperature: t, temperatureUnit: "C" }),
            ...(a.fan_level !== undefined && { fanLevel: a.fan_level }),
          };
          const res = await getJson(ctx.fetch, url(`/pods/${encodeURIComponent(a.id as string)}/acStates`), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ acState }),
          });
          return { id: a.id, room: pod.room?.name, requested: acState, result: res };
        },
      },
    ],
  };
};
