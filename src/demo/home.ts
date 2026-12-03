import type { AppConfig } from "../core/config.js";

/**
 * A virtual home for trying Gesher without hardware (`gesher demo`, the Hugging Face Space).
 *
 * Only the DEVICES are simulated: this answers HTTP exactly like the Switcher bridge and Shelly
 * devices do (same paths, same fields, same quirks such as `{}` answers), so every request goes
 * through the real connectors, the real safety rules and the real panel. Each visitor gets their
 * own home; nothing is shared and nothing leaves the process.
 */

type Lang = "en" | "he";

interface Relay {
  kind: "switcher" | "shelly";
  on: boolean;
  /** When it switches itself off (hardware timer), ms since epoch. */
  offAt?: number;
  onSince?: number;
  watts: number;
}
interface Ac {
  on: boolean;
  mode: string;
  target: number;
  room: number;
  fan: string;
  swing: boolean;
  changedAt: number;
}
interface Schedule {
  schedule_id: string;
  start_time: string;
  end_time: string;
  days: string[];
}

const NAMES: Record<Lang, Record<string, string>> = {
  en: {
    home: "Home", office: "Haifa office", bathroom: "Bathroom", living: "Living room", garden: "Garden", room3: "Room 3",
    boiler: "Water heater", ac: "Living room AC", lamp: "Living room light", pump: "Garden pump", office_light: "Office light", office_ac: "Office AC",
  },
  he: {
    home: "בית", office: "משרד חיפה", bathroom: "אמבטיה", living: "סלון", garden: "גינה", room3: "חדר 3",
    boiler: "דוד שמש", ac: "מזגן סלון", lamp: "תאורת סלון", pump: "משאבת גינה", office_light: "תאורת משרד", office_ac: "מזגן משרד",
  },
};

export function demoConfig(lang: Lang = "en"): AppConfig {
  const n = NAMES[lang];
  return {
    language: lang,
    limits: { boilerMaxMinutes: 90 },
    connectors: {
      switcher: {
        bridgeUrl: "http://bridge.demo:8000",
        devices: [
          { id: "boiler", name: n.boiler, aliases: lang === "he" ? ["דוד", "boiler"] : ["boiler", "dud"], site: n.home, room: n.bathroom, type: "touch", deviceId: "d00001", ip: "192.0.2.2", key: "00", role: "boiler" },
          { id: "living-ac", name: n.ac, aliases: lang === "he" ? ["מזגן"] : ["AC"], site: n.home, room: n.living, type: "breeze", deviceId: "d00002", ip: "192.0.2.3", key: "00" },
          { id: "office-ac", name: n.office_ac, site: n.office, room: n.room3, type: "breeze", deviceId: "d00003", ip: "192.0.2.4", key: "00" },
        ],
      },
      shelly: {
        devices: [
          { id: "living-light", name: n.lamp, site: n.home, room: n.living, host: "192.0.2.10", role: "light" },
          { id: "garden-pump", name: n.pump, site: n.home, room: n.garden, host: "192.0.2.11", role: "pump" },
          { id: "office-light", name: n.office_light, site: n.office, room: n.room3, host: "192.0.2.12", role: "light" },
        ],
      },
    },
  };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const hms = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((x) => String(x).padStart(2, "0")).join(":");
};

/** A fetch that answers like the real devices of the demo home. `now` is injectable for tests. */
export function demoFetch(now: () => number = Date.now): typeof fetch {
  const relays: Record<string, Relay> = {
    d00001: { kind: "switcher", on: false, watts: 2050 },
    "192.0.2.10": { kind: "shelly", on: true, watts: 9 },
    "192.0.2.11": { kind: "shelly", on: false, watts: 750 },
    "192.0.2.12": { kind: "shelly", on: false, watts: 12 },
  };
  const acs: Record<string, Ac> = {
    d00002: { on: false, mode: "COOL", target: 24, room: 26.5, fan: "AUTO", swing: false, changedAt: now() },
    d00003: { on: true, mode: "COOL", target: 23, room: 23.4, fan: "LOW", swing: false, changedAt: now() },
  };
  const schedules: Record<string, Schedule[]> = {
    d00001: [{ schedule_id: "0", start_time: "06:00", end_time: "06:45", days: ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY"] }],
  };

  /** Hardware timers run out; ACs slowly pull the room toward the target. */
  const tick = () => {
    const t = now();
    for (const r of Object.values(relays)) if (r.on && r.offAt !== undefined && t >= r.offAt) Object.assign(r, { on: false, offAt: undefined });
    for (const a of Object.values(acs)) {
      const minutes = (t - a.changedAt) / 60000;
      const goal = a.on ? a.target : 26.5;
      a.room = Math.round((a.room + (goal - a.room) * Math.min(1, minutes / 20)) * 10) / 10;
      a.changedAt = t;
    }
  };

  return (async (input: string | URL, init?: RequestInit) => {
    tick();
    const u = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

    // Shelly Gen2 local RPC
    if (u.pathname.startsWith("/rpc/")) {
      const r = relays[u.hostname];
      if (!r) throw new TypeError("fetch failed");
      if (u.pathname === "/rpc/Switch.GetStatus") {
        return json({ id: 0, source: "demo", output: r.on, apower: r.on ? r.watts : 0, voltage: 230.4, temperature: { tC: 41.2 } });
      }
      if (u.pathname === "/rpc/Switch.Set") {
        const was = r.on;
        r.on = u.searchParams.get("on") === "true";
        const after = Number(u.searchParams.get("toggle_after") ?? 0);
        r.offAt = r.on && after > 0 ? now() + after * 1000 : undefined;
        return json({ was_on: was });
      }
      return json({ code: 404, message: "No handler" }, 404);
    }

    // Switcher bridge (switcher_webapi)
    const id = u.searchParams.get("id") ?? "";
    const r = relays[id];
    const ac = acs[id];
    switch (u.pathname) {
      case "/switcher/get_state": {
        if (!r) break;
        const left = r.on && r.offAt ? r.offAt - now() : 0;
        return json({
          state: r.on ? "ON" : "OFF",
          time_left: hms(left),
          time_on: hms(r.on && r.onSince ? now() - r.onSince : 0),
          auto_shutdown: "01:30:00",
          power_consumption: r.on ? r.watts : 0,
          electric_current: r.on ? Math.round((r.watts / 230) * 10) / 10 : 0,
        });
      }
      case "/switcher/turn_on":
        if (!r) break;
        Object.assign(r, { on: true, onSince: now(), offAt: now() + Number(body.minutes ?? 90) * 60000 });
        return json({});
      case "/switcher/turn_off":
        if (!r) break;
        Object.assign(r, { on: false, offAt: undefined });
        return json({});
      case "/switcher/get_schedules":
        return json(
          (schedules[id] ?? []).map((s) => ({
            ...s,
            recurring: s.days.length > 0,
            duration: hms((toMin(s.end_time) - toMin(s.start_time) + 1440) % 1440 * 60000).replace(/^0/, ""),
            display: "",
          })),
        );
      case "/switcher/create_schedule": {
        const list = (schedules[id] ??= []);
        if (list.length >= 8) return json({ error: "no free schedule slot" }, 400);
        const free = [...Array(8).keys()].map(String).find((x) => !list.some((s) => s.schedule_id === x))!;
        const days = ((body.days as string[] | undefined) ?? []).map((d) => d.toUpperCase());
        list.push({ schedule_id: free, start_time: String(body.start), end_time: String(body.stop), days });
        return json({}); // like the real bridge: no confirmation, Gesher reads the list back
      }
      case "/switcher/delete_schedule": {
        const list = schedules[id] ?? [];
        const i = list.findIndex((s) => s.schedule_id === String(body.schedule));
        if (i < 0) return json({ error: `schedule ${String(body.schedule)} does not exist` }, 404);
        list.splice(i, 1);
        return json({});
      }
      case "/switcher/get_breeze_state":
        if (!ac) break;
        return json({ state: ac.on ? "ON" : "OFF", mode: ac.mode, fan_level: ac.fan, temperature: ac.room, target_temperature: ac.target, swing: ac.swing ? "ON" : "OFF", remote_id: "DEMO0001" });
      case "/switcher/control_breeze_device":
        if (!ac || method !== "PATCH") break;
        if (body.device_state !== undefined) ac.on = body.device_state === "on";
        if (body.thermostat_mode !== undefined) ac.mode = String(body.thermostat_mode).toUpperCase();
        if (body.target_temp !== undefined) ac.target = Number(body.target_temp);
        if (body.fan_level !== undefined) ac.fan = String(body.fan_level).toUpperCase();
        if (body.thermostat_swing !== undefined) ac.swing = body.thermostat_swing === "on";
        return json({});
    }
    return json({ error: "not found" }, 404);
  }) as typeof fetch;
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
};
