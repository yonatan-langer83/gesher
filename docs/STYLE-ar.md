# Arabic style guide · دليل الأسلوب العربي

- Modern Standard Arabic (فصحى مبسطة), short plain sentences, no dialect words
  in UI text.
- Gender-neutral where possible: prefer nouns and impersonal forms
  (يلزم التأكيد، لا توجد أجهزة) over addressing the reader as masculine.
- Brand names (Shelly, Sensibo, SolarEdge, Switcher, Gesher) and technical
  identifiers (`config.json`, `{placeholders}`, `confirm: true`) stay in Latin
  letters, unchanged.
- Numbers and units stay Western digits with Latin units (W, kW, °C), matching
  the Hebrew catalog.
- Terms follow the Arabic section of [GLOSSARY.md](../GLOSSARY.md): جهاز
  (device), مرحل (relay), سخان ماء (water heater), مكيف (air conditioner),
  حد الأمان (safety limit), تأكيد (confirmation), أداة (tool), جسر (bridge).
- Status is `draft` until a native speaker has reviewed every row; the
  reviewer is then named in `locales/ar/language.json` (`reviewed_by`) and in
  [ATTRIBUTION.md](../ATTRIBUTION.md).
