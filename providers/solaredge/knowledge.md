# Provider knowledge: SolarEdge

The living file for SolarEdge: what we know, where it comes from, and what to watch. Update it **before** changing the connector. Structured facts are in [passport.json](passport.json).

## Summary

Solar inverter monitoring. Official cloud API, read-only in Gesher: current power flow (PV, load, grid) and site overview. No device control, so no shared capabilities yet.

## Chain

Gesher → HTTPS → SolarEdge monitoring cloud (`https://monitoringapi.solaredge.com`). Data is a few minutes behind the inverter.

## Endpoints

| Gesher tool | Request | Answer used |
|---|---|---|
| `solaredge_power_now` | `GET /site/{siteId}/currentPowerFlow` | `siteCurrentPowerFlow.PV/LOAD/GRID.currentPower` (kW) |
| `solaredge_overview` | `GET /site/{siteId}/overview` | `overview` (energy today, month, lifetime) |

## Quirks

| # | Quirk | Source | Handling |
|---|---|---|---|
| 1 | API has a daily request limit per site | DERIVED (docs) | Read-only tools, no polling |
| 2 | Not yet verified with a real site in Gesher | – | Stage stays `build` |

## Updating

1. Check the API docs and change log (link in `passport.json`); record the date in `api.checked`.
2. On a real device: record answers into `fixtures/` (mark each `REAL` with the date), add the model to `devices_tested`.
3. Fix the connector, run `npm test`, add a quirk row for anything surprising.
