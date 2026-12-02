# Provider knowledge: Shelly

The living file for Shelly: what we know, where it comes from, and what to watch. Update it **before** changing the connector. Structured facts are in [passport.json](passport.json).

## Summary

Wi-Fi relays (Gen2+) used for water heaters, lights and pumps. Official local RPC API over HTTP, no account or cloud needed. State is measured on the device (output, power, voltage, energy). Water heaters use the relay's own timer (`toggle_after`) so they switch off even if Gesher stops.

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
