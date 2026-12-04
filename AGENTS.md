# AGENTS.md: rules for AI coding agents (and everyone else)

AI-assisted contributions are welcome. AI changes who does the work, not who owns the result: a pull request is judged like any other, with no extra trust and no extra suspicion. These rules make that judgement easy.

## Before you start

1. **Structure before more work.** If a task is hard because of how the code or the files are organised, propose fixing the structure first.
2. **Claim the work.** Comment on the issue (or open one with the connector template) before writing code. An open claim younger than 7 days, or with an open pull request, means hands off: help that work instead.
3. **Search first.** Look for open pull requests and issues on the same vendor or feature. Don't duplicate; build on the work that is furthest ahead.

## House rules

1. **Safety beats features.** Choose the risk level honestly (`read` < `write` < `critical`). Physical limits go in the connector and throw `SafetyError`. Prefer the device's own safety features (hardware timers) over software promises.
2. **One home for text.** Never write user-facing sentences in code. Add a key to `locales/en/messages.tsv` and to every other language in the same pull request ([docs/I18N.md](docs/I18N.md)).
3. **Hebrew is first-class.** Follow [docs/STYLE-he.md](docs/STYLE-he.md) and [GLOSSARY.md](GLOSSARY.md). Gender-neutral, read line by line, AI-written rows marked in [ATTRIBUTION.md](ATTRIBUTION.md).
4. **Docs in both languages.** A change to `README.md`, `CONTRIBUTING.md` or `docs/CONNECTOR_GUIDE.md` updates its `.he.md` twin in the same pull request.
5. **No secrets** in code, tests, logs or tool output. Use `getJson`, which redacts keys. Every environment variable the code reads is listed in `.env.schema` (Varlock; `npm test` fails otherwise), secrets marked `@sensitive`, values never committed ([docs/design/SECRETS.md](docs/design/SECRETS.md)).
6. **Testable without hardware.** Use `ctx.fetch`; add tests with a fake API for every read, write and safety limit. A test must fail without your change.
7. **Small pull requests.** One connector or one change per pull request. Don't stack pull requests unless one truly depends on the other.
8. **Read back what a script wrote** before committing. Passing checks don't catch wrong prose.
9. **Honest state.** Every status returns `state_source` (`measured` / `reported` / `assumed`). One-way (infrared) devices never fill on/off from memory: use `requireExplicitPower`.
10. **Vendor names** only to say what is supported. Feature names use our own words.
11. **Know before you build.** New providers, device models and languages follow [docs/ONBOARDING.md](docs/ONBOARDING.md) stage by stage; the passport (`providers/<id>/passport.json`) must match the code, and `docs/API.md` must be regenerated (`npm run docs:api`).
12. **Shared words.** Use the shared tools, capability names, input names and device kinds before inventing new ones; check [docs/API.md](docs/API.md) for conflicts.
13. **Cryptography.** No home-made cryptography; anything new works over TLS 1.3, and a cloud connector's passport says whether the vendor negotiates the post-quantum hybrid X25519MLKEM768. See [docs/design/CRYPTOGRAPHY.md](docs/design/CRYPTOGRAPHY.md).
14. **Security review.** A change to safety rules, the runner, a connector, config loading, secrets, the panel or setup gets a security review with Cloudflare's security-audit skill (pinned version, guidance mode on the diff); minor releases get a full audit. Findings never go into public issues, pull requests or chats: confirmed ones become a private advisory ([SECURITY.md](SECURITY.md), [docs/design/SECURITY-AUDIT.md](docs/design/SECURITY-AUDIT.md)).
15. **Don't move the goalposts.** A change may add tests and checks, never weaken, skip or delete one to get green; if a test is truly wrong, say why in its own pull request. Tests, scripts, CI and `package.json` need the maintainer's review (`.github/CODEOWNERS`). Skipped or todo tests fail `npm test`.
16. **Every escape becomes a check.** A bug that reached `main` or a release gets a test that fails on the old code, in the fix's pull request.
17. **New gates start in observe mode.** A new automated check first only reports what it would block (about two weeks), then blocks. A check that blocks good work on day one gets deleted, and then protects nothing.

## Checks before every push

```bash
npm ci
npm test        # build + all tests, including the translation checks
```

## Every pull request description: the contribution record

1. **Goal:** the issue or problem, in one or two sentences.
2. **Plan:** what you changed and why this approach. If the plan changed while working, say how.
3. **Bounded change:** files touched, and what you left out on purpose.
4. **Evidence:** the exact commands and results, on the current head, and whether you ran the real thing (`npx gesher demo`, the panel, a real device), not only the tests.
5. **Not checked:** what you did not or could not verify, named plainly (for example: "no real device, fake API only"; "Windows not run"). An empty list is a claim too.
6. **Decision stays with people:** open questions for the maintainers go here, not hidden in code.

The template in `.github/pull_request_template.md` has these sections. Commits end with a `Verified-by:` line naming the check that ran (`Verified-by: npm test 104/104`), or `Verified-by: none` for changes no check covers.
