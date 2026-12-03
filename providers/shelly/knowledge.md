# Provider knowledge: Shelly

The living file for Shelly: what we know, where it comes from, and what to watch. Update it **before** changing the connector. Structured facts are in [passport.json](passport.json).

## Summary

Wi-Fi relays (Gen2+) used for water heaters, lights and pumps. Official local RPC API over HTTP, no account or cloud needed. State is measured on the device (output, power, voltage, energy). Water heaters use the relay's own timer (`toggle_after`) so they switch off even if Gesher stops.

### Schedules (researched 2026-12-03, from the official docs; not yet tested on a device)

- **Stored on the device**, Gen2+ local RPC: `Schedule.Create`, `Schedule.List`, `Schedule.Update`, `Schedule.Delete`. A job is `{id, enable, timespec, calls}`: a cron-like `timespec` with seconds first (`"0 34 17 * * SUN,MON,…"`) plus the RPC calls to run (e.g. `Switch.Set {id: 0, on: true}`). Source: shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Schedule.
- Sunrise and sunset times (`@sunrise`, `@sunset+30`) are supported (shelly-cli docs), useful for solar water heaters.
- **No built-in "once"**: weekly (or yearly with a date). A one-time schedule needs the same approach as Switcher: Gesher deletes it after it ran.
- A schedule for "on for 45 minutes" can be one job calling `Switch.Set {on: true, toggle_after: 2700}`, so the device's own timer switches it off (to verify on a device).
- To map to the shared `schedules` capability: list → start/end/days/one_time from `timespec` and the calls; create → one job; delete → `Schedule.Delete`.

### Remote access (researched 2026-12-03)

- **Official Cloud Control API** with a per-account `auth_key` and server URI: v2 (beta) gets the state of up to 10 devices per call and sets switches, covers and lights. Source: shelly-api-docs.shelly.cloud/cloud-control-api/communication-v2. This is an allowed route for the hosted Gesher (official, encrypted, no device at home).
- Schedules through the cloud: **not found** in the v2 docs. The older cloud API could set `schedule_rules` for first-generation devices (Shelly forum). Open question; if the cloud can't manage schedules, the hosted Gesher can keep the schedule itself and send on/off at the time.

## Chain

Gesher → HTTP on the home network → Shelly device (`http://<host>/rpc/...`). Gen1 devices (older REST API) are not supported.

## Endpoints

| Gesher tool | Request | Answer used |
|---|---|---|
| `shelly_get_status` | `GET /rpc/Switch.GetStatus?id=<channel>` | `output` (on/off), `apower` (W), `voltage` (V), `temperature.tC`, `aenergy.total` (Wh) |
| `shelly_set_switch` | `GET /rpc/Switch.Set?id=<channel>&on=<bool>[&toggle_after=<seconds>]` | – |

## Quirks

| # | Quirk | Source | Handling |
|---|---|---|---|
| 1 | Not yet verified on a real device in Gesher | – | Stage stays `build` until a capture and a device test |
| 2 | Device password (digest auth) not supported | DERIVED (docs) | Documented in `access.auth` |

## Updating

1. Check the API docs and change log (link in `passport.json`); record the date in `api.checked`.
2. On a real device: record answers into `fixtures/` (mark each `REAL` with the date), add the model to `devices_tested`.
3. Fix the connector, run `npm test`, add a quirk row for anything surprising.
