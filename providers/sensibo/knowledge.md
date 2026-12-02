# Provider knowledge: Sensibo

The living file for Sensibo: what we know, where it comes from, and what to watch. Update it **before** changing the connector. Structured facts are in [passport.json](passport.json).

## Summary

Cloud-connected infrared AC controllers. Official REST API with a personal API key. Room temperature and humidity are measured; the AC's on/off and settings are assumed (the last infrared command).

## Chain

Gesher → HTTPS → Sensibo cloud (`https://home.sensibo.com/api/v2`) → Sensibo pod → infrared → AC.

## Endpoints

| Gesher tool | Request | Answer used |
|---|---|---|
| `sensibo_list_acs` | `GET /users/me/pods?fields=id,room,acState,measurements` | `acState` (`on`, `mode`, `targetTemperature`, `fanLevel`), `measurements.temperature`, `measurements.humidity` |
| `sensibo_set_ac` | `POST /pods/{id}/acStates` body `{acState}` | – |

## Quirks

| # | Quirk | Source | Handling |
|---|---|---|---|
| 1 | Infrared: the AC's real state is never seen | DERIVED (how infrared works) | `state_source: assumed`; `on` required with every change |
| 2 | Not yet verified with a real pod in Gesher | – | Stage stays `build` |

## Updating

1. Check the API docs and change log (link in `passport.json`); record the date in `api.checked`.
2. On a real device: record answers into `fixtures/` (mark each `REAL` with the date), add the model to `devices_tested`.
3. Fix the connector, run `npm test`, add a quirk row for anything surprising.
