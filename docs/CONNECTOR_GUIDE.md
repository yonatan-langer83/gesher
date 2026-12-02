# Adding a connector

A connector teaches `il-home-mcp` one vendor. It only translates between the vendor's API and simple tools. Safety (permissions, confirmation, loop protection) is handled by the core, so you don't write it again.

## 1. Claim the vendor

Open an issue: `Connector: <Vendor>` with the API docs link, how it connects (local / cloud), and which devices you can test on.

## 2. Create the folder

```
src/connectors/<vendor>/index.ts
```

Use the vendor name in lowercase as the id (`switcher`, `coolautomation`, `somfy`).

## 3. Write the factory

```ts
import { z } from "zod";
import { getJson } from "../../core/http.js";
import { SafetyError, type ConnectorFactory, type ToolDef } from "../../core/types.js";

export interface AcmeConfig { apiKey: string }

export const createAcme: ConnectorFactory<AcmeConfig> = (config, ctx) => ({
  id: "acme",
  vendor: "Acme",
  tools: (): ToolDef[] => [
    {
      name: "acme_get_status",          // always prefixed with the connector id
      title: "Get Acme status",
      description: "What it returns, in units the model can use.",
      risk: "read",                     // read | write | critical
      input: { device: z.string() },
      run: async (a) => getJson(ctx.fetch, `https://api.acme.example/devices/${a.device}?api_key=${config.apiKey}`),
    },
  ],
});
```

## 4. Register it

Add one line to `src/connectors/index.ts`:

```ts
acme: createAcme,
```

## 5. Rules

- **Pick the risk honestly.** Anything that moves, heats, opens or arms is at least `write`. Gates, doors, locks, alarms and main circuits are `critical`.
- **Enforce physical limits inside `run`** with `ctx.limits` and throw `SafetyError` with a clear message. Prefer the device's own safety features (hardware timers) over software promises.
- **Always use `ctx.fetch`** (never the global `fetch`) so tests can mock the API.
- **Never return secrets.** Use `getJson`, which redacts `api_key` / `apiKey` from errors.
- **Return small, named fields** with units in the name (`power_w`, `temperature_c`), not the vendor's raw payload.
- **Respect rate limits.** Note quotas in a comment at the top of the file.
- **Local first** when the device supports it: faster, works without internet, no vendor cloud dependency.

## 6. Test without hardware

Add cases to `test/` using a fake `fetch` that answers like the real API (see `test/server.test.ts`). A pull request needs tests for: listing tools, one read, one write, and every safety limit you added.

```bash
npm test
```

## 7. Document

Add a row to the device table in the README and the tools table.
