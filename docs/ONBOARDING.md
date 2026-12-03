# Onboarding protocol: providers, devices, languages

English | [עברית](ONBOARDING.he.md)

Gesher grows like a franchise: every new provider, device model and language goes through the same steps, in the same order, leaving the same files behind. **We know before we build.** Tests enforce the order (`test/onboarding.test.ts`), so a skipped step fails the build instead of surfacing in someone's home.

Where things stand: `npm run providers`. What the AI can call: [docs/API.md](API.md) (generated).

## What every provider leaves behind

```
providers/<id>/
  passport.json   structured facts, checked by tests: stage, access, API, tools, capabilities, endpoints, devices tested
  knowledge.md    the living file: Summary, Chain, Endpoints, Quirks, Updating (every fact with its source and date)
  fixtures/       recorded API answers, each marked REAL (seen on a device, dated) or DERIVED (from docs or code)
src/connectors/<id>/   the code, only from stage 3
```

`<id>` is lowercase letters and digits, and is also the prefix of every tool (`switcher_…`). `gesher_` is reserved for shared tools.

## Provider: five stages

Each stage has a **gate**: what must be true before the next one starts. The date each stage was reached goes into `passport.json` → `stages`.

### Stage 1: research (no code)

Answer every question below in `knowledge.md`, with a source for each answer (link, document, or "tested on <date>"). Unknown is a valid answer; a guess is not.

**The product**
- [ ] Which devices, which models, how common in Israel? Which kinds (from the shared list in `src/core/types.ts`)?
- [ ] What do people actually want from it by voice? (The 3 most common requests.)

**Access**

Two rules decide which routes are allowed (decided 2026-12-03):
- **Never an unofficial or insecure route.** No decoded vendor protocols, no fixed keys, no unencrypted links, no storing customers' vendor passwords. If the only way in is one of these, the answer is a partnership, not a workaround.
- **The hosted Gesher needs no device at home.** Remote control comes from the vendor's official cloud API, a partnership, or devices that connect to the cloud themselves. Local-only routes stay for the self-run version.

- [ ] Official API? Local (home network), cloud, or both? If none: is there a maintained community library or bridge, and who maintains it?
- [ ] Authentication: account, API key, token, local key? How does a user get it? Does it expire?
- [ ] Terms of use: are we allowed to integrate? Rate limits?
- [ ] Network needs: same network, guest-network isolation, ports, discovery method. *(Switcher: discovery failed on a guest network.)*

**Truth**
- [ ] For each value: **measured** on the device, **reported** by the vendor's service, or **assumed** (one-way, e.g. infrared)? *(Breeze: the AC's on/off is assumed.)*
- [ ] Does a write return a real confirmation, or just "OK"? How do we verify? *(Switcher bridge: always `{}`; we read back.)*
- [ ] Time: whose clock and time zone? Dates supported? *(Switcher: schedules used today's date; passed times silently dropped.)*
- [ ] Ids: stable, or reused after delete? *(Switcher schedule ids are reused.)*

**Safety**
- [ ] What can go physically wrong (heat, water, locks, gates)? Which actions are `write`, which `critical`?
- [ ] Does the device have its own safety (hardware timer, limits)? Prefer it over software promises.

**People**
- [ ] Who maintains the API or library? Is there a contact, a community, an open issue tracker?
- [ ] What would the vendor gain from Gesher? (Input for the partnership playbook.)

Then create `passport.json` at stage `research`. **Gate:** all questions answered or explicitly unknown.

### Stage 2: spec (still no code)

- [ ] `knowledge.md` → **Endpoints**: every request we will make, with the answer fields, units and meaning.
- [ ] Recorded answers in `fixtures/` (from the docs or a library's code: `DERIVED`; from a device: `REAL`). No ids, IPs or keys.
- [ ] **Capabilities**: which shared ones (`status`, `power`, `climate`, `schedules`) the provider supports, and which provider-only tools are still needed (e.g. schedules). New shared capability? Propose it first; it changes every provider.
- [ ] **Tool names and inputs**, checked against [docs/API.md](API.md): same words for the same things (`device`, `on`, `minutes`, `target_temperature_c`). No new word where an existing one fits.
- [ ] Risk level and safety limits for each tool.
- [ ] Texts needed (titles, errors), listed by key.
- [ ] `passport.json`: endpoints, tools, capabilities, kinds; stage `spec`.

**Gate:** Yonatan approves the spec.

### Stage 3: build

Follow [CONNECTOR_GUIDE.md](CONNECTOR_GUIDE.md). In one pull request:
- [ ] `src/connectors/<id>/`, registered in `src/connectors/index.ts`; `devices()` returns naming, kind and capabilities.
- [ ] Tests against a fake API for every read, write and safety limit, plus a contract test on the fixtures.
- [ ] Texts in **every** language (`locales/*/messages.tsv`).
- [ ] `sample_config` in the passport (fake values); stage `build`.
- [ ] `npm run docs:api` and `npm test`: the passport must match the code exactly.
- [ ] README devices table and `docs/connectors/<id>.md` (setup), in English and Hebrew.

**Gate:** `npm test` passes; the passport matches the code.

### Stage 4: verified (real device)

- [ ] Run every tool on a real device; record answers (`npm run capture:<id>` where a capture script exists) and replace `DERIVED` fixtures with `REAL` ones.
- [ ] Add each model to `devices_tested` with the date, and `tested_by` / `report` when a community member tested it ([docs/TESTING.md](TESTING.md), device test report form). Devices nobody on the team owns are verified this way.
- [ ] Every surprise becomes a row in **Quirks**, with the test that protects it.

**Gate:** every endpoint has a recorded answer, at least one `REAL`.

### Stage 5: published

- [ ] Version bump, README "Versions" line, release note.
- [ ] If there is a maintainer or vendor contact: share what was built, following the partnership playbook (we show, we don't ask).

## After launch: keeping a provider current

- **Review period:** `review_every_days` in the passport; `npm run providers` shows what is due.
- **When the API changes** (contract test fails, a user reports it, or the vendor announces it):
  1. Record the new answers (capture) and compare with `fixtures/`.
  2. Update `knowledge.md` and `passport.json` (`api.version`, `api.checked`) **first**.
  3. Then fix the connector; keep old answers working if devices in the field still give them.
  4. Add a quirk row and a test for the change.
- **When a vendor opens an official API:** treat it as a new access route: run stages 1–4 for it inside the same provider, then switch over, keeping the old route until the new one is verified.
- **Retiring a provider:** mark it in the README, keep the passport and knowledge (history), remove the connector in a major version.

## A new device model of an existing provider

Smaller loop, same rule (know, then build):
- [ ] Knowledge: model, type code, what differs (new fields, missing features, token needed?).
- [ ] New kind? Add it to `DEVICE_KINDS` and the panel texts first.
- [ ] Record its answers; add tests for the differences.
- [ ] Add to `devices_tested` after a real test.

## A new language

- [ ] `locales/<code>/language.json`: name, native name, direction (`ltr`/`rtl`), first day of the week, status `draft`, style guide.
- [ ] `locales/<code>/messages.tsv` with **every** key (the tests compare with English).
- [ ] A style guide (`docs/STYLE-<code>.md`) for tone and grammar choices, like the Hebrew one (gender-neutral forms).
- [ ] Mark AI-written rows in `ATTRIBUTION.md`; status becomes `reviewed` only after a native speaker reviewed it (`reviewed_by`).
- [ ] Right-to-left languages: check the panel (numbers, units, Latin names inside text).

Docs translations follow the same pattern: README, CONTRIBUTING, CONNECTOR_GUIDE and this file have twins (`.<code>.md`).

## How Gesher talks inside (for orientation)

```
AI / panel click
  → shared tool (gesher_get_status | gesher_set_power | gesher_set_climate | gesher_*_schedule…)   one verb for every brand
     or provider tool (switcher_create_schedule …)                              what only one brand has
  → runner: policy → loop guard → confirmation → input check                    src/core/runner.ts
  → connector tool (limits inside) → provider API                              src/connectors/<id>/
```

By default (`"tools": "core"`, since 0.5.3) the AI sees the shared tools plus only the provider tools they don't cover, so the list stays short however many providers join. A new provider tool that a capability covers is therefore hidden from the AI; its own description still has to be clear for `"tools": "all"`. Keep descriptions short: the size of the tool list is tested ([EFFICIENCY.md](design/EFFICIENCY.md)).
