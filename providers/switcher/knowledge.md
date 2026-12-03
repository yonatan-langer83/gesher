# Provider knowledge: Switcher

English | [עברית](#עברית)

How Gesher talks to Switcher devices, what each answer looks like, and every quirk found so far. **Read this before changing the Switcher connector.** Every fact has a source: `REAL` (seen on a device) or `DERIVED` (read from the bridge or library code), with a date.

## Summary

Israeli water-heater relays, plugs and the Breeze infrared AC controller. No official API: Gesher talks to the community bridge `switcher_webapi`, which uses the `aioswitcher` library over the local network. Relays are measured (power, current); the Breeze is infrared, so its on/off is assumed. Status, power and climate are wired to the shared tools; schedules are Switcher-only tools.

### Remote access (researched 2026-12-03)

- The Switcher app controls devices from outside the home through Switcher's own cloud (`appserver.switcher.co.il`): each device keeps an outbound connection to it. Source: aioswitcher PR #847 (traffic capture: no local packets when the app toggles a device).
- There is **no official cloud API**. An unofficial Home Assistant integration (shaulbarlev/switcher-cloud) decodes the app's protocol: plain TCP with a fixed app key, the user's Switcher password stored. **Rejected** under the access rules in docs/ONBOARDING.md.
- Decision: the hosted Gesher reaches Switcher only through a **partnership** (an approved, revocable, encrypted account link). Until then Switcher is local-only (self-run Gesher).

## Chain

```mermaid
flowchart LR
  G[Gesher<br/>switcher connector] -- HTTP --> W[switcher_webapi<br/>Docker, port 8000]
  W -- aioswitcher --> D[Switcher device<br/>TCP 9957 / 10000]
  D -. UDP broadcast<br/>20002 · 20003 · 10002 · 10003 .-> Disc[switcher-discover-devices]
```

| Part | Version tested | Notes |
|---|---|---|
| switcher_webapi | Docker `latest`, Dec 2026 (aioswitcher 6.7.0) | Image sets `Asia/Jerusalem` time zone by default |
| Switcher Touch | type `030b`, key `04`, no token | Water heater, measured relay + power |
| Switcher Breeze | type `0e01`, key `0b`, no token, Electra remote `ELEC7014` | AC controller over infrared |

Every request carries the device in the query: `type`, `id`, `ip`, optional `key` (login key; default `00`). Newer models (Runner S11/S12, lights, Heater) also need a `token`; not supported in Gesher yet.

## Endpoints used

| Gesher tool | Method + path | Body | Answer | Fixture |
|---|---|---|---|---|
| `switcher_get_status` | `GET /switcher/get_state` | – | `state` ON/OFF, `time_left`, `time_on`, `auto_shutdown` (HH:MM:SS), `power_consumption` (W, int), `electric_current` (A) | `get_state.touch.on.json` (REAL) |
| `switcher_set_power` | `POST /switcher/turn_on` · `/turn_off` | `{"minutes": n}` (on only, optional) | `{}` | `turn_on.json` (DERIVED) |
| `switcher_list_schedules` | `GET /switcher/get_schedules` | – | list of `schedule_id`, `recurring`, `days` (UPPERCASE weekday names), `start_time`, `end_time` (HH:MM), `duration`, `display` | `get_schedules.one.json` (REAL + DERIVED `display`) |
| `switcher_create_schedule` | `POST /switcher/create_schedule` | `{"start","stop","days":[Weekday…]}` | `{}` always | `create_schedule.json` (REAL) |
| `switcher_delete_schedule` | `DELETE /switcher/delete_schedule` | `{"schedule": id}` | `{}`; **404** `{"error":"schedule X does not exist"}` | `delete_schedule.missing.json` (REAL) |
| `switcher_ac_get_status` | `GET /switcher/get_breeze_state` | – | `state`, `mode` (AUTO/DRY/FAN/COOL/HEAT), `fan_level` (LOW/MEDIUM/HIGH/AUTO), `temperature` (°C, room), `target_temperature` (int), `swing` (ON/OFF), `remote_id` | `get_breeze_state.off.json` (DERIVED) |
| `switcher_ac_set` | `PATCH /switcher/control_breeze_device` | `remote_id` + any of `device_state` on/off, `thermostat_mode`, `target_temp`, `fan_level`, `thermostat_swing` (lowercase) | `{}` | `control_breeze_device.json` (DERIVED; on/off REAL through Gesher) |

Enums are serialized by **name** (UPPERCASE) in answers, but sent by **display value** (lowercase) in requests.

## Quirks (each one is a test)

| # | Quirk | Source | Gesher's handling | Test |
|---|---|---|---|---|
| 1 | Control and schedule answers are always `{}`; they don't say whether the device took the change | REAL 2026-12-02 | Read the schedule list back after create/delete | `switcher schedules: device that ignores the change…` |
| 2 | One-time schedules are built from **today's date** (library has no date field); a time already passed is **dropped silently** by the device | REAL 2026-12-02 (19:20 → "06:00" not stored; "21:00" stored) | Later today = one-time; passed time = tomorrow's weekday + automatic delete after it ran | `switcher schedules: one-time by default…` |
| 3 | The **device accepts other dates** when given tomorrow's timestamp (protocol uses full Unix timestamps) | REAL 2026-12-02 (test script, app showed it) | Proposed upstream: aioswitcher #1000 | – |
| 4 | Schedule ids are **reused** (e.g. after deleting in the Switcher app) | REAL 2026-12-02 | Cleanup matches id + times + weekday | `switcher one-time cleanup never deletes a reused id…` |
| 5 | Schedule times use the **bridge's clock**; image default is Asia/Jerusalem | DERIVED (Dockerfile) | Docs: `-e TZ=…` outside Israel | – |
| 6 | Breeze reports `target_temperature: 0` when unknown; the library would replace it with the remote's **minimum** | REAL value 2026-12-02 + DERIVED library code | Turn-on uses `defaultTempC` (24) when the stored target is out of range | `switcher AC (Breeze): … safe turn-on…` |
| 7 | Infrared commands carry the **full state**; missing fields are filled from the Breeze's memory, which misses changes made with the AC's own remote | DERIVED (aioswitcher `control_breeze_device`) | `on` required with every AC change; status `state_source: assumed` | `infrared ACs: a settings change without explicit on/off is refused…` |
| 8 | Toggle-type remotes (one power button) decide from memory whether to press power | DERIVED (`remotes.py`, `OnOffType`) | Documented; linked power meter planned | – |
| 9 | Error answers can include the request URL with the login key | REAL 2026-12-02 | `redact()` hides `key`, `token`, `auth_key`, `api_key`, `password` | `bridge 404 on delete: … login key never shown` |
| 10 | Discovery needs the PC and device on the same (non-guest) network; Windows Public profile blocks the broadcasts | REAL 2026-12-02 | `docs/RUN-WINDOWS.md` | – |

## Updating this spec

1. On a real setup: `npm run capture:switcher` (read-only; removes id, IP and key).
2. Compare `providers/switcher/fixtures/captured/*.json` with the fixtures here; replace `DERIVED` ones with `REAL` captures, and add the date to the table.
3. `npm test`. The **contract test** fails if a field Gesher relies on disappears or is renamed. Fix the connector, then add a quirk row.

---

<div dir="rtl">

## עברית

המסמך מתאר איך Gesher מדבר עם מכשירי Switcher: השרשרת (Gesher ← הגשר `switcher_webapi` ← הספרייה `aioswitcher` ← המכשיר), כל נקודת קצה והתשובה שלה, ו**כל החריגות שמצאנו**, כל אחת עם מקור (`REAL` = נצפה במכשיר, `DERIVED` = נקרא מהקוד), תאריך, הטיפול ב־Gesher והבדיקה שמגינה עליה.

לפני כל שינוי במחבר של Switcher קוראים את המסמך. כדי לעדכן: מריצים `npm run capture:switcher` (קריאה בלבד, בלי מזהה, IP ומפתח), משווים לקבצי הבדיקה, ומריצים `npm test`. בדיקת החוזה נכשלת אם שדה ש־Gesher נשען עליו נעלם או שונה שמו.

</div>
