import { getJson } from "../../core/http.js";
import type { ConnectorFactory, ToolDef } from "../../core/types.js";

/**
 * SolarEdge inverters via the Monitoring API (read only).
 * Docs: https://knowledge-center.solaredge.com/sites/kc/files/se_monitoring_api.pdf
 * Note: the monitoring API has a daily request quota per site; don't poll every few seconds.
 */

export interface SolarEdgeConfig {
  apiKey: string;
  siteId: string;
  baseUrl?: string;
}

export const createSolarEdge: ConnectorFactory<SolarEdgeConfig> = (config, ctx) => {
  const base = config.baseUrl ?? "https://monitoringapi.solaredge.com";
  const url = (path: string) =>
    `${base}/site/${encodeURIComponent(config.siteId)}${path}?api_key=${encodeURIComponent(config.apiKey)}`;

  return {
    id: "solaredge",
    vendor: "SolarEdge",
    tools: (): ToolDef[] => [
      {
        name: "solaredge_power_now",
        title: "Current solar power flow",
        description:
          "Live power flow of the site: solar production (PV), house consumption (LOAD), grid import/export " +
          "and battery, in kW. Use this to decide when there is surplus solar (e.g. to heat the boiler).",
        risk: "read",
        input: {},
        run: async () => {
          const r = (await getJson(ctx.fetch, url("/currentPowerFlow"))) as {
            siteCurrentPowerFlow?: Record<string, { currentPower?: number; status?: string } | string | unknown>;
          };
          const f = r.siteCurrentPowerFlow ?? {};
          const kw = (k: string) => (f[k] as { currentPower?: number } | undefined)?.currentPower ?? null;
          const pv = kw("PV");
          const load = kw("LOAD");
          return {
            unit: f.unit ?? "kW",
            solar_production: pv,
            consumption: load,
            grid: kw("GRID"),
            storage: kw("STORAGE"),
            surplus: pv !== null && load !== null ? Math.round((pv - load) * 100) / 100 : null,
          };
        },
      },
      {
        name: "solaredge_overview",
        title: "Solar production overview",
        description: "Energy produced today, this month, this year and lifetime, plus current power.",
        risk: "read",
        input: {},
        run: async () => {
          const r = (await getJson(ctx.fetch, url("/overview"))) as { overview?: Record<string, unknown> };
          return r.overview ?? r;
        },
      },
    ],
  };
};
