import { createSocket } from "node:dgram";

/**
 * Finds Switcher devices on the local network by listening to the status broadcasts they send
 * every few seconds (UDP ports 20002/20003, newer firmware 10002/10003). Read-only: nothing is sent.
 * Offsets follow aioswitcher's bridge.py (DatagramParser), Apache-2.0.
 */

export const SWITCHER_PORTS = [20002, 10002, 20003, 10003];

/** Model code (bytes 74–75) → Gesher's `type`. Models Gesher can't control yet map to null. */
const MODELS: Record<string, { type: string | null; model: string }> = {
  "030f": { type: "mini", model: "Switcher Mini" },
  "01a8": { type: "plug", model: "Switcher Power Plug" },
  "030b": { type: "touch", model: "Switcher Touch" },
  "01a7": { type: "v2esp", model: "Switcher V2 (esp)" },
  "01a1": { type: "v2qual", model: "Switcher V2 (qualcomm)" },
  "0317": { type: "v4", model: "Switcher V4" },
  "0e01": { type: "breeze", model: "Switcher Breeze" },
  "0c01": { type: null, model: "Switcher Runner" },
  "0c02": { type: null, model: "Switcher Runner Mini" },
  "0f01": { type: null, model: "Switcher Runner S11" },
  "0f02": { type: null, model: "Switcher Runner S12" },
  "0f04": { type: null, model: "Switcher Light SL01" },
  "0f07": { type: null, model: "Switcher Light SL01 Mini" },
  "0f05": { type: null, model: "Switcher Light SL02" },
  "0f08": { type: null, model: "Switcher Light SL02 Mini" },
  "0f06": { type: null, model: "Switcher Light SL03" },
  "031f": { type: null, model: "Switcher Heater" },
};
const LENGTHS = new Set([165, 168, 159, 203, 207, 171]);

export interface FoundSwitcher {
  /** Gesher config `type`, or null when Gesher doesn't support the model yet. */
  type: string | null;
  model: string;
  name: string;
  deviceId: string;
  key: string;
  ip: string;
}

/** Parse one broadcast. Returns null for anything that isn't a Switcher status message. */
export function parseSwitcherBroadcast(msg: Buffer, ip: string): FoundSwitcher | null {
  if (msg.length < 76 || !LENGTHS.has(msg.length) || msg.readUInt16BE(0) !== 0xfef0) return null;
  const code = msg.subarray(74, 76).toString("hex");
  const known = MODELS[code] ?? { type: null, model: `Switcher (model ${code})` };
  return {
    ...known,
    name: msg.subarray(42, 74).toString("utf8").replace(/\0+$/, "").trim(),
    deviceId: msg.subarray(18, 21).toString("hex"),
    key: msg.subarray(40, 41).toString("hex"),
    ip,
  };
}

/** Listen for `ms` milliseconds; one entry per device. Ports that are busy are skipped. */
export async function discoverSwitchers(ms = 8000): Promise<{ found: FoundSwitcher[]; listening: number[] }> {
  const found = new Map<string, FoundSwitcher>();
  const listening: number[] = [];
  const sockets = await Promise.all(
    SWITCHER_PORTS.map(
      (port) =>
        new Promise<ReturnType<typeof createSocket> | null>((resolve) => {
          const s = createSocket({ type: "udp4", reuseAddr: true });
          s.on("message", (msg, rinfo) => {
            const d = parseSwitcherBroadcast(msg, rinfo.address);
            if (d) found.set(d.deviceId, d);
          });
          s.once("error", () => {
            s.close();
            resolve(null);
          });
          s.bind(port, () => {
            listening.push(port);
            resolve(s);
          });
        }),
    ),
  );
  await new Promise((r) => setTimeout(r, ms));
  for (const s of sockets) s?.close();
  return { found: [...found.values()], listening };
}
