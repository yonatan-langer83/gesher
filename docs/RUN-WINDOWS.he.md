<div dir="rtl">

# הרצת Gesher ב־Windows

[English](RUN-WINDOWS.md) | עברית

התקנה שלב אחר שלב ל־Windows 10/11, עם דוד Switcher כדוגמה. המדריך נכתב מתוך ההתקנה הראשונה על מכשיר אמיתי, וכל בעיה בטבלת התקלות באמת קרתה.

> **קיצור דרך:** כשמותקנים Node.js ו־Docker Desktop, מפעילים את הגשר (שלב 4) ומריצים ב־PowerShell את `npx gesher setup`. הפקודה מוצאת את המכשירים, כותבת את ההגדרות ומחברת את Claude Desktop, במקום שלבים 3, 5 ו־7. המדריך עדיין שימושי לבנייה מקוד המקור ולפתרון תקלות.

**מה רץ איפה:** Claude Desktop או MCP Inspector מפעילים את Gesher (Node.js). Gesher פונה לגשר `switcher_webapi` שרץ ב־Docker, והגשר מדבר עם ה־Switcher ברשת הביתית.

## 1. התקנת הכלים

ב־PowerShell:

</div>

```powershell
winget install --id Git.Git -e
winget install --id Docker.DockerDesktop -e
winget install --id OpenJS.NodeJS.LTS -e     # skip if `node -v` shows v20 or newer
winget install --id Python.Python.3.12 -e    # skip if `python --version` works
```

<div dir="rtl">

מפעילים מחדש את המחשב. פותחים את **Docker Desktop** פעם אחת, מאשרים את התנאים ומחכים ל־**Engine running**. מומלץ להפעיל את האפשרות *Start Docker Desktop when you sign in*.

בודקים בחלון PowerShell **חדש**:

</div>

```powershell
node -v; python --version; git --version; docker info --format "{{.ServerVersion}}"
```

<div dir="rtl">

## 2. המחשב וה־Switcher באותה רשת

- ה־Switcher צריך להיות מחובר לרשת ה־Wi-Fi **הראשית**, לא לרשת **אורחים**. רשת אורחים מפרידה בין המכשירים: אפליקציית Switcher עדיין עובדת, אבל המחשב לא יראה את ה־Switcher לעולם.
- שם רשת אחד יכול לכסות גם 2.4 GHz וגם 5 GHz. ה־Switcher משתמש ב־2.4 GHz באופן אוטומטי.
- מסמנים את הרשת הביתית כ־**Private**, ב־PowerShell **כמנהל מערכת**. משתמשים בשם `InterfaceAlias` ש־`Get-NetConnectionProfile` מציג, למשל `WiFi`:

</div>

```powershell
Get-NetConnectionProfile
Set-NetConnectionProfile -InterfaceAlias "WiFi" -NetworkCategory Private
New-NetFirewallRule -DisplayName "Switcher discovery (UDP)" -Direction Inbound -Protocol UDP -LocalPort 20002,20003,10002,10003 -Action Allow -Profile Private
```

<div dir="rtl">

## 3. מציאת ה־Switcher

</div>

```powershell
pip install aioswitcher
switcher-discover-devices 60
```

<div dir="rtl">

רושמים את `device_id`, `device_key`, `ip_address` ואת הדגם מתוך `device_type` (למשל `Switcher Touch` ← `touch`; ראו [docs/connectors/switcher.md](connectors/switcher.md)). אם אפשר, כדאי לקבע ל־Switcher כתובת IP בנתב.

## 4. הפעלת הגשר של Switcher

</div>

```powershell
docker run -d --restart unless-stopped -p 127.0.0.1:8000:8000 --name switcher_webapi tomerfi/switcher_webapi:latest
Invoke-RestMethod "http://localhost:8000/switcher/get_state?type=touch&id=<device_id>&ip=<ip_address>&key=<device_key>"
```

<div dir="rtl">

אמורים להופיע `state`, `power_consumption` ו־`time_left`. ‏`127.0.0.1` משאיר את הגשר נגיש רק מהמחשב הזה, ולא משאר הרשת.

זה שלב חד־פעמי. ‏`--restart unless-stopped` מעלה את הגשר מחדש בכל פעם ש־Docker פועל, ו־Docker Desktop ממשיך לרוץ ברקע (אייקון הלווייתן ליד השעון) גם אחרי שסוגרים את החלון שלו. לבדיקה: ‏`docker ps` מציג את `switcher_webapi` במצב *Up*. אם יוצאים מ־Docker Desktop או מכבים את *Start Docker Desktop when you sign in*, הפקודות ל־Switcher מפסיקות לעבוד עד ש־Docker פועל שוב.

## 5. התקנת Gesher וכתיבת קובץ ההגדרות

</div>

```powershell
cd $HOME
git clone https://github.com/yonatan-langer83/gesher
cd gesher
npm ci
npm run build
```

<div dir="rtl">

כותבים את `config.json` (מחליפים את הערכים בתוך `< >`):

</div>

```powershell
$json = @'
{
  "language": "he",
  "limits": { "boilerMaxMinutes": 90 },
  "connectors": {
    "switcher": {
      "bridgeUrl": "http://localhost:8000",
      "devices": [
        { "id": "boiler", "name": "דוד שמש", "type": "touch", "deviceId": "<device_id>", "ip": "<ip_address>", "key": "<device_key>", "role": "boiler" }
      ]
    }
  }
}
'@
[System.IO.File]::WriteAllText("$HOME\gesher\config.json", $json)
```

<div dir="rtl">

## 6. בדיקה בלי AI: MCP Inspector

</div>

```powershell
$env:GESHER_CONFIG="$HOME\gesher\config.json"
npx @modelcontextprotocol/inspector node dist/src/index.js
```

<div dir="rtl">

Connect ← **Tools** ← `switcher_get_status` ← **Execute Tool**. לכיבוי משתמשים ב־*Edit as JSON*: `{"device": "boiler", "on": false, "confirm": true}`.

## 7. חיבור ל־Claude Desktop

**Settings ← Developer ← Edit Config**. מוסיפים את `mcpServers` ברמה העליונה של הקובץ, ומשאירים את כל השאר כמו שהוא. הנתיבים זהים לדוגמה [במדריך באנגלית](RUN-WINDOWS.md#7-connect-claude-desktop).

סוגרים את Claude Desktop דרך הסמל ליד השעון (סגירת החלון לא מספיקה) ופותחים מחדש. ב־**Settings ← Developer** אמור להופיע *gesher · Running*. שואלים: "מה מצב הדוד?"

## פתרון תקלות

| מה רואים | הסיבה | הפתרון |
|---|---|---|
| תזמון פועל בשעה הלא נכונה | השעון של הגשר באזור זמן אחר (ברירת המחדל היא שעון ישראל) | יוצרים את הגשר מחדש עם אזור הזמן: `docker rm -f switcher_webapi`, ואז `docker run … -e TZ=<אזור זמן> …` |
| `git pull`: *Your local changes to … package-lock.json would be overwritten* | `npm install` שינה את קובץ הנעילה | `git checkout -- package-lock.json`, אחר כך `git pull` ו־`npm ci` (לא משנה את קובץ הנעילה) |
| `git` או `docker` לא מזוהים | לא מותקנים, או חלון PowerShell ישן | התקנה (שלב 1) ופתיחת חלון חדש |
| `failed to connect to the docker API … docker_engine` | Docker Desktop לא פועל | פותחים את Docker Desktop ומחכים ל־*Engine running* |
| `switcher-discover-devices` לא מדפיס כלום | ה־Switcher ברשת אורחים, הרשת מסומנת Public, או חומת האש | שלב 2 |
| `New-NetFirewallRule : Access is denied` | PowerShell לא רץ כמנהל מערכת | לחיצה ימנית על PowerShell ← Run as administrator |
| Gesher לא קורא את `config.json` שנשמר ב־PowerShell | גרסאות ישנות של Gesher ותו ה־BOM ש־PowerShell 5.1 מוסיף | עדכון Gesher (`git pull`, `npm run build`), או שמירה עם `[System.IO.File]::WriteAllText` כמו למעלה |
| ב־Claude Desktop: "expected string, received undefined at device" | האפליקציה שלחה את הקריאה לכלי בלי הפרמטרים (נצפה ב־Claude Desktop ל־Windows, דצמבר 2026) | בודקים עם `"GESHER_DEBUG": "1"` ב־`env`: היומן מציג `[gesher debug] tools/call …`. מגרסה 0.2.1 אפשר לוותר על שם המכשיר כשמוגדר רק מכשיר אחד, כך ששאלות על מצב עובדות. להפעלה ולכיבוי צריך את הפרמטרים: בינתיים משתמשים ב־MCP Inspector |

מצב דיבאג: מוסיפים `"GESHER_DEBUG": "1"` ל־`env`. כל קריאה לכלי נרשמת ביומן השרת (**Settings ← Developer ← gesher ← View logs**).

</div>
