# Adding a connector

English | [עברית](CONNECTOR_GUIDE.he.md)

A connector teaches the platform one vendor. It only translates between the vendor's API and simple tools. Safety (permissions, confirmation, loop protection) and languages are handled by the core, so you don't write them again.

This guide is **stage 3** of the [onboarding protocol](ONBOARDING.md). Research and spec (`providers/<id>/knowledge.md` and `passport.json`) come first; the tests refuse a connector without them.

## 1. Claim the vendor

Open an issue with the **New connector** template: API docs link, how it connects (local / cloud / bridge), and which devices you can test on.

## 2. Create the folder

```
src/connectors/<vendor>/index.ts
docs/connectors/<vendor>.md        # setup guide, English + Hebrew
```

Use the vendor name in lowercase as the id (`coolautomation`, `somfy`).

## 3. Write the factory

```ts
import { z } from "zod";
import { getJson } from "../../core/http.js";
import { findDevice, SafetyError, type ConnectorFactory, type ToolDef } from "../../core/types.js";

export interface AcmeConfig { apiKey: string; devices: { id: string; name: string }[] }

export const createAcme: ConnectorFactory<AcmeConfig> = (config, ctx) => ({
  id: "acme",
  vendor: "Acme",
  tools: (): ToolDef[] => [
    {
      name: "acme_get_status",          // always prefixed with the connector id
      description: "For the AI model: what it returns, with units.",  // English
      risk: "read",                     // read | write | critical
      input: { device: z.string() },
      run: async (a) => {
        const d = findDevice(config.devices, a.device as string | undefined);   // optional if only one device; translated errors
        return getJson(ctx.fetch, `https://api.acme.example/devices/${d.id}?api_key=${config.apiKey}`);
      },
    },
  ],
});
```

## 4. Register it and add its titles

- One line in `src/connectors/index.ts`: `acme: createAcme,`
- A title for every tool in **every** `locales/<lang>/messages.tsv`:

```
tool.acme_get_status.title	Acme device status
```
```
tool.acme_get_status.title	מצב מכשיר Acme
```

## 5. Naming and the device directory

- Device config types extend `DeviceNaming` (`id`, `name`, `aliases`, `site`, `room`).
- Look devices up with `findDevice(devices, ref)`: it accepts id, name, alias or "site / name", and refuses ambiguous names. Names only need to be unique within a site.
- Implement `devices()` on the connector so every device appears in `gesher_list_devices` with its `kind` (from `DEVICE_KINDS` in `src/core/types.ts`).
- In `devices()`, declare `capabilities`: which of your tools serve the shared tools. `status` (required), `power` (receives `on` and optional `minutes`), `climate` (receives `on`, `mode`, `target_temperature_c`, `fan_level`), `schedules` (a list tool plus `create`, receiving `start`, `duration_minutes`, `days`, and `delete`, receiving `schedule_id`). Use the shared input names in your own tools, so the forwarding needs no translation.
- Fill `tools`, `capabilities`, `kinds` and `sample_config` in `providers/<id>/passport.json`, then run `npm run docs:api`.

## 6. Rules

- **Pick the risk honestly.** Anything that moves, heats, opens or arms is at least `write`. Gates, doors, locks, alarms and main circuits are `critical`.
- **Enforce physical limits** inside `run` with `ctx.limits`, and throw `new SafetyError("<message key>", { …params })`. New messages go into every language. Use the shared `checkBoilerMinutes` for water heaters.
- **Every status returns `state_source`**: `measured`, `reported` or `assumed` (type `StateSource` in `core/types.ts`).
- **Infrared / one-way devices:** call `requireExplicitPower(args, [settings…])` before sending, so a settings change can never switch the appliance from an outdated memory.
- **Prefer the device's own safety features** (hardware timers) over software promises.
- **Always use `ctx.fetch`**, never the global `fetch`, so tests can mock the API.
- **Never return secrets.** `getJson` redacts `api_key` / `apiKey` from errors.
- **Return small, named fields** with units in the name (`power_w`, `temperature_c`).
- **Respect rate limits.** Note quotas in a comment at the top of the file.
- **Local first** when the device supports it: faster, works without internet.

## 7. Test without hardware

Add cases to `test/` with a fake `fetch` that answers like the real API (see `test/server.test.ts`). Cover: listing tools, one read, one write, every safety limit. The translation checks will tell you if a title is missing.

```bash
npm test
```

## 8. Document

A row in the device table of `README.md` **and** `README.he.md`, and the setup guide in `docs/connectors/<vendor>.md`.
