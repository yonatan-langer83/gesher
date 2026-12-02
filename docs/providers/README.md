# Provider specs

English | [עברית](#עברית)

One spec per provider, so new features and updates never break what already works.

| Provider | Spec | Fixtures | Capture |
|---|---|---|---|
| Switcher (relays, Breeze) | [switcher.md](switcher.md) | `test/fixtures/switcher/` | `npm run capture:switcher` |
| Shelly | planned | – | – |
| Sensibo | planned | – | – |
| SolarEdge | planned | – | – |

## What every spec contains

1. **The chain**: Gesher → (bridge / cloud) → device, with versions tested.
2. **Endpoints**: method, path, request, answer fields with units, and which Gesher tool uses each.
3. **Fixtures**: real answers saved as test files (`REAL`, with date), or answers read from code (`DERIVED`) until a real capture replaces them. No ids, IPs or keys.
4. **Quirks**: everything surprising, each with source, date, how Gesher handles it, and the test that protects it.
5. **Contract test**: fails when a field Gesher relies on changes.
6. **How to update**: a read-only capture script, then compare and run the tests.

<div dir="rtl">

## עברית

לכל ספק יש מסמך מפרט אחד, כדי שתכונות חדשות ועדכונים לא ישברו את מה שכבר עובד. כל מפרט כולל: השרשרת והגרסאות שנבדקו, נקודות הקצה והתשובות, קבצי בדיקה מתשובות אמיתיות (`REAL`) או מהקוד (`DERIVED`), כל החריגות עם המקור והבדיקה שמגינה עליהן, בדיקת חוזה, ואיך מעדכנים.

</div>
