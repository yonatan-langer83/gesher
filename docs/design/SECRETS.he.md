<div dir="rtl">

# סודות: לא בקבצים, אלא באחסון מאובטח

**סטטוס:** מדיניות מ־3 בדצמבר 2026 (Gesher 0.5.6); ‏Varlock אומץ בגרסה 0.5.7.

## למה

סוכני AI לכתיבת קוד קוראים את הקבצים במחשב ובפרויקטים. קובץ `.env` גלוי או `config.json` עם מפתחות API נמצאים במרחק prompt injection אחד, commit לא זהיר אחד או לוג שהודבק אחד מדליפה. ב־2 בדצמבר 2026 ‏Cloudflare קנתה את Varlock בדיוק בגלל זה. ‏Varlock הוא כלי קוד פתוח שמחליף קבצי `.env` פזורים בקובץ `.env.schema` שנשמר ב־Git: הסוכנים רואים את השמות, הסוגים והכללים של כל הגדרה, אבל אף פעם לא את הערכים, שמגיעים ממנהל סיסמאות או מאחסון סודות בזמן ההרצה.

התבנית, בלי קשר לכלי:
1. **לתאר את ההגדרות בקובץ בלי סודות** (שמות, סוגים, מה רגיש, מאיפה מקבלים). לשמור אותו ב־Git.
2. **לשמור את הערכים באחסון מאובטח:** מחזיק המפתחות של מערכת ההפעלה, מנהל סיסמאות או אחסון סודות בענן.
3. **לטעון אותם בזמן ההרצה** רק לתהליך שצריך אותם, ולא לשום מקום אחר.
4. **אף פעם לא להדביק סוד בצ'אט, בלוג, ב־issue או ב־commit.**

## לאן הולכים הסודות של Gesher

| סוד | המקום הכי טוב | גם בסדר | אף פעם |
|---|---|---|---|
| מפתחות API של Sensibo ו־SolarEdge (ענן) | **משתמשי התוסף:** ההגדרות של תוסף Gesher ב־Claude Desktop ‏(Keychain ב־macOS, ‏Credential Manager ב־Windows). **משתמשי קוד המקור או npx:** ‏Varlock, למטה. בשני המקרים ב־`config.json` כתוב `"apiKey": "${SENSIBO_API_KEY}"`. | מנהל סיסמאות שמזריק משתני סביבה (‏1Password `op run`, ‏Bitwarden) | טקסט גלוי ב־`config.json`, קובץ `.env` גלוי, או בלוק `env` ב־`claude_desktop_config.json` |
| מפתחות של מכשירי Switcher (רשת מקומית בלבד) | `config.json` בתיקיית הבית (`~/.gesher`), בלי לשתף אותו | – | צילומי מסך, issues, צ'אטים |

החלק של Gesher:
- **התרעה בהפעלה** כש־`config.json` שומר פרטי גישה לענן כטקסט גלוי, עם הדרך לתקן (מגרסה 0.5.6).
- **הגדרות בתוסף** לשני מפתחות הענן, מסומנות כרגישות, כך ש־Claude Desktop שומר אותן באחסון מאובטח.
- **אין סוד באף תשובה:** תוצאות כלים ושגיאות מסתירות מפתחות (`getJson`); ‏`GESHER_DEBUG` רושם את הפרמטרים של הכלים, ואין בהם מפתחות.
- **ערכי `${NAME}` עוברים escaping** כשהם מוכנסים, כך שמפתח חריג לא שובר את ההגדרות.

## עם Varlock ‏(Gesher 0.5.7)

במאגר של Gesher יש קובץ [`.env.schema`](../../.env.schema) שנשמר ב־Git: כל הגדרה ש־Gesher קורא, הסוג שלה ומה מהן סודי, בלי ערכים. ‏`npm test` מריץ את `npm run env:check`, שבודק שהסכמה תקינה ונכשל אם הקוד קורא משתנה שלא מופיע בסכמה (`varlock audit`). איסוף נתוני השימוש האנונימי של Varlock כבוי בבדיקה הזאת.

כדי לתת ל־Gesher מפתח ענן עם Varlock, מהתיקייה שבה נמצא Gesher:

1. להצפין את המפתח. ההצפנה קשורה למחשב הזה: לשבב האבטחה שלו (TPM או Secure Enclave) כשיש, ואחרת לקובץ מפתח מקומי:
   ```
   npx varlock encrypt
   ```
   להדביק את המפתח כשמתבקשים. מודפסת שורת דוגמה, `SOME_SENSITIVE_KEY=varlock("local:…")`.
2. בקובץ `.env.local` באותה תיקייה, לכתוב `SENSIBO_API_KEY=` ואחריו את החלק `varlock("local:…")`. הקובץ לא נשמר ב־Git, ואי אפשר לפענח את הערך במחשב אחר.
3. ב־`config.json` לכתוב `"apiKey": "${SENSIBO_API_KEY}"`.
4. להפעיל את Gesher דרך Varlock. בהגדרות של Claude Desktop, הרשומה של Gesher הופכת ל־(Windows, להתאים את שני הנתיבים):

</div>

   ```json
   "gesher": {
     "command": "cmd",
     "args": ["/c", "npx", "-y", "varlock@1.25.0", "run", "--path", "C:\\Users\\you\\gesher\\", "--",
              "node", "C:\\Users\\you\\gesher\\dist\\src\\index.js"],
     "env": { "GESHER_CONFIG": "C:\\Users\\you\\.gesher\\config.json", "VARLOCK_TELEMETRY_DISABLED": "1" }
   }
   ```

<div dir="rtl">

5. לבדוק בלי לחשוף כלום: `npx varlock load` מציג כל הגדרה, והסודות מוסתרים.

לפני commit, ‏`npx varlock scan --staged` בודק שאף ערך סודי מהסכמה לא מופיע בקבצים שעומדים להישמר (`npx varlock scan --install-hook` הופך את זה לאוטומטי).

## כללים לתורמים (ולכל הפרויקטים שלנו)

1. אין סוד בקוד, בבדיקות, ב־fixtures, בלוגים או במסמכים; הבדיקות משתמשות במפתחות מזויפים.
2. פרויקט שצריך הגדרות שומר ב־Git קובץ `.env.schema` של Varlock בלי ערכים, עם `@sensitive` על כל סוד, ובודק אותו ב־CI ‏(`varlock load` ו־`varlock audit`). ‏`.env`, ‏`.env.local` וקבצי הגדרות אמיתיים נשארים ב־`.gitignore`.
3. להפעיל ב־GitHub סריקת סודות והגנה מ־push בכל מאגר.
4. לתת לסוכני AI שמות וממלאי מקום, אף פעם לא ערכים. סוד שהודבק פעם בצ'אט או נשמר ב־commit מחליפים.

## מקורות

- [Cloudflare buys Varlock to keep AI coding agents away from secrets, ‏The Next Web](https://thenextweb.com/news/cloudflare-varlock-secrets-ai-coding-agents) (2 בדצמבר 2026)
- [Varlock](https://varlock.dev/)
- [Claude Desktop: הגדרות רגישות של תוספים נשמרות באחסון המאובטח של מערכת ההפעלה](https://support.claude.com/en/articles/10949351)

</div>
