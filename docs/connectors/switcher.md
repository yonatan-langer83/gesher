# Switcher

English | [עברית](#עברית)

Switcher devices (water heater switches, Touch, plugs) are controlled through the community bridge [switcher_webapi](https://github.com/TomerFi/switcher_webapi), which runs on a computer in the same local network as the devices (a Raspberry Pi, NAS, or any always-on machine).

## 1. Run the bridge

```bash
docker run -d --restart unless-stopped -p 8000:8000 --name switcher_webapi tomerfi/switcher_webapi:latest
```

## 2. Find your device id, IP and type

Use the discovery script from [aioswitcher](https://github.com/TomerFi/aioswitcher/blob/main/docs/scripts.md) (Python):

```bash
pip install aioswitcher
switcher-discover-devices 30   # listens 30 seconds for devices on the network
```

It prints each device's id (6 characters), IP and model. Model → `type`: `mini`, `touch`, `plug`, `v2esp`, `v2qual`, `v4`. Some newer models also need a login `key`.

Give the device a fixed IP in your router, so it doesn't change.

**On Windows**, the full walkthrough (Docker, firewall, guest Wi-Fi) is in [RUN-WINDOWS.md](../RUN-WINDOWS.md).

## 3. Configure

```json
"switcher": {
  "bridgeUrl": "http://192.168.1.10:8000",
  "devices": [
    { "id": "boiler", "name": "Dud shemesh", "type": "touch", "deviceId": "a1b2c3", "ip": "192.168.1.60", "role": "boiler" }
  ]
}
```

`role: "boiler"` turns on the runtime safety limit: every "on" command sends Switcher's own auto-off timer.

## Tools

| Tool | Risk | What it does |
|---|---|---|
| `switcher_list_devices` | read | Configured devices and role |
| `switcher_get_status` | read | On/off, watts, amps, time left, auto-shutdown setting |
| `switcher_set_power` | write | On (with auto-off minutes) or off |
| `switcher_list_schedules` | read | Schedules stored on the device |
| `switcher_create_schedule` | write | Store a schedule: `start` (HH:MM, device time) + `duration_minutes`, once or on `days`; the boiler limit applies |
| `switcher_delete_schedule` | write | Delete a schedule by id |

Schedules live **on the Switcher itself**: they run even if this server, the bridge or the internet is down. A device has a limited number of schedule slots (about 8).

---

<div dir="rtl">

## עברית

מכשירי Switcher (מפסקי דוד, Touch, שקעים) נשלטים דרך הגשר הקהילתי `switcher_webapi`, שרץ על מחשב באותה רשת ביתית (Raspberry Pi, NAS או כל מחשב שפועל תמיד).

1. מריצים את הגשר עם הפקודה `docker run` שלמעלה.
2. מוצאים את מזהה המכשיר, כתובת ה־IP והדגם עם הפקודה `switcher-discover-devices` של `aioswitcher`. מומלץ לקבע למכשיר כתובת IP בנתב.
**ב־Windows**, ההדרכה המלאה (Docker, חומת אש, רשת אורחים) נמצאת ב־[RUN-WINDOWS.he.md](../RUN-WINDOWS.he.md).

3. מוסיפים את המכשיר לקובץ ההגדרות. `role: "boiler"` מפעיל את מגבלת הבטיחות: כל הדלקה שולחת גם טיימר כיבוי אוטומטי של Switcher עצמו.

</div>
