# Switcher

English | [עברית](#עברית)

Switcher devices (water heater switches, Touch, plugs) are controlled through the community bridge [switcher_webapi](https://github.com/TomerFi/switcher_webapi), which runs on a computer in the same local network as the devices (a Raspberry Pi, NAS, or any always-on machine).

## 1. Run the bridge

```bash
docker run -d --restart unless-stopped -p 8000:8000 --name switcher_webapi tomerfi/switcher_webapi:latest
```

Schedules are encoded with the **bridge's clock**. The bridge image is set to Israel time (`Asia/Jerusalem`) by default. Outside Israel, add your zone to the `docker run` command, e.g. `-e TZ=Europe/Berlin`, or the schedules run at the wrong hour.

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

- **Schedules run once by default.** Repeats only when you ask ("every Thursday", "every day").
- **Why "once tomorrow" needs a trick:** the Switcher library has no date field; it combines the time with today's date, and the device silently drops a time that has passed. So for a one-time schedule on another day, Gesher stores a weekday schedule and **deletes it automatically after it has run**: right away if Gesher is running then, otherwise at the next Gesher start or call. If Gesher does not run for a whole week, it may run one more time. (A hosted Gesher runs all the time, which removes this gap.) The "once" list is kept in `~/.gesher/switcher-one-time.json` (`dataDir` in the config, or `GESHER_DATA_DIR`).
- **Default duration:** 45 minutes when none is given, for schedules and for "turn on the water heater". Change it per device with `"defaultMinutes": 30`. Devices with another role (plugs) get no timer on "turn on now" unless they have `defaultMinutes`.
- Gesher reads the device's list back after every create or delete, and reports an error if the device did not take the change.

---

<div dir="rtl">

## עברית

מכשירי Switcher (מפסקי דוד, Touch, שקעים) נשלטים דרך הגשר הקהילתי `switcher_webapi`, שרץ על מחשב באותה רשת ביתית (Raspberry Pi, NAS או כל מחשב שפועל תמיד).

1. מריצים את הגשר עם הפקודה `docker run` שלמעלה. התזמונים מחושבים לפי השעון של הגשר, והגשר מוגדר כברירת מחדל לשעון ישראל. מחוץ לישראל מוסיפים לפקודה את אזור הזמן, למשל `-e TZ=Europe/Berlin`.
2. מוצאים את מזהה המכשיר, כתובת ה־IP והדגם עם הפקודה `switcher-discover-devices` של `aioswitcher`. מומלץ לקבע למכשיר כתובת IP בנתב.
**ב־Windows**, ההדרכה המלאה (Docker, חומת אש, רשת אורחים) נמצאת ב־[RUN-WINDOWS.he.md](../RUN-WINDOWS.he.md).

3. מוסיפים את המכשיר לקובץ ההגדרות. `role: "boiler"` מפעיל את מגבלת הבטיחות: כל הדלקה שולחת גם טיימר כיבוי אוטומטי של Switcher עצמו.

4. **תזמונים** נשמרים ב־Switcher עצמו ופועלים גם כשהמחשב כבוי. כברירת מחדל תזמון פועל **פעם אחת**, וחוזר רק כשמבקשים ("כל יום חמישי", "כל יום"). הספרייה לא שולחת תאריך, ולכן תזמון חד־פעמי ליום אחר נשמר במכשיר כתזמון שבועי, ו־Gesher **מוחק אותו אוטומטית אחרי שפעל**: מיד אם Gesher פועל באותה שעה, ואחרת בהפעלה או בשימוש הבא. אם Gesher לא פועל שבוע שלם, התזמון עלול לפעול פעם נוספת. (Gesher מנוהל בענן פועל כל הזמן, וזה סוגר את הפער.)
5. **משך ברירת מחדל:** 45 דקות כשלא מציינים משך, גם בתזמון וגם ב"תדליק את הדוד". אפשר לשנות לכל מכשיר עם `"defaultMinutes": 30`.

</div>
