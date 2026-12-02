import type { ConnectorFactory } from "../core/types.js";
import { createShelly } from "./shelly/index.js";
import { createSensibo } from "./sensibo/index.js";
import { createSolarEdge } from "./solaredge/index.js";

/**
 * The connector registry. Adding a vendor = one folder + one line here.
 * See docs/CONNECTOR_GUIDE.md.
 */
export const CONNECTORS: Record<string, ConnectorFactory<any>> = {
  shelly: createShelly,
  sensibo: createSensibo,
  solaredge: createSolarEdge,
};
