<!-- English or Hebrew is fine. אפשר לכתוב באנגלית או בעברית. -->

## Goal · מטרה
<!-- The issue or problem, in one or two sentences. Closes #… -->

## Plan · תוכנית
<!-- What you changed and why this approach. -->

## Bounded change · היקף השינוי
<!-- Files touched. What you left out on purpose. -->

## Evidence · בדיקות
<!-- Exact commands and results on the current head. -->
- [ ] `npm test` passes (including translation checks)
- [ ] Ran the real thing, not only the tests (`npx gesher demo`, the panel, or a device)
- [ ] No test or check weakened, skipped or deleted (AGENTS.md rule 15)
- [ ] Tested on a real device: <!-- model + firmware, or "no, fake API only" -->
- [ ] Security review (AGENTS.md rule 14): <!-- "done, nothing confirmed", or "not needed: docs only". Never paste findings here: report them privately (SECURITY.md). -->

## Not checked · מה לא נבדק
<!-- What you did not or could not verify. "Nothing" is a claim too. -->

## Languages · שפות
- [ ] New or changed messages added to `locales/en` **and** `locales/he`
- [ ] Docs changed in both languages (`.md` and `.he.md`)
- [ ] AI-written Hebrew marked in `ATTRIBUTION.md`

## Open questions for maintainers · שאלות פתוחות
