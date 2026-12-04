# Security audits

**Status:** policy since 4 December 2026. Tool: Cloudflare's open source [security-audit skill](https://github.com/cloudflare/security-audit-skill) (MIT), the single-repo starting point of Cloudflare's own vulnerability harness.

Gesher switches real devices: water heaters, ACs, and later gates and locks. A security bug here is a physical risk, not only a data leak. So beside tests and code review, the code gets an adversarial security audit on a fixed rhythm.

## What the skill does

A coding agent runs six phases: map the architecture and trust boundaries, hunt by attack class with isolated agents, have a fresh agent try to disprove every candidate, write structured findings, verify them again independently, and report. Only a complete source trace with an observed result counts as *confirmed*; everything else stays *needs validation* or *rejected*. A single run finds about half of what repeated runs find, so runs are additive.

## Install (pinned)

```bash
npx skills add https://github.com/cloudflare/security-audit-skill#c1c8a8c1471069fb0e188eeaff69b8e8db6564a8 \
  --skill security-audit
```

Pinned to the reviewed commit `c1c8a8c` (14 Sep 2026). Moving the pin is a pull request that says what changed upstream.

## When

| Moment | Mode | Scope |
|---|---|---|
| A pull request that touches safety rules, the runner, a connector, config loading, secrets, the panel or setup | Guidance: "security review this change" | The diff |
| Before every minor release (0.6, 0.7 …) | Full audit, `quick` profile | Whole repo |
| Before a new connector in the `critical` category (gates, locks, alarms) | Full audit, `standard` | Runner, policy and that connector |
| Before the remote (HTTP) transport or the hosted version goes live | Full audit, `deep` | Whole repo plus the deployment |

## What to point it at in Gesher

Name these trust boundaries in the request, so the reconnaissance starts from them:

- **The AI is not trusted.** Every tool argument can come from a prompt injection (a web page, an email, a device name). The runner (policy, loop guard, confirmation, input check) must hold whatever the model sends. Companion: `AI-AND-LLM.md`.
- **Names and vendor data reach the model.** Device names, rooms and vendor status text are shown to the AI; `src/core/names.ts` filters them. Companion: `AI-AND-LLM.md`.
- **Configuration and secrets.** `config.json`, `${}` expansion, `.env.schema`, the OS keychain fields of the Claude Desktop extension, redaction in `getJson`.
- **Local network.** The Switcher bridge listens on `127.0.0.1:8000` without authentication: any program on the same computer can use it. Shelly is reached over plain local HTTP. Companion: `DESKTOP-MOBILE-AND-LOCAL-IPC.md`.
- **The panel.** `ui/panel.html` runs inside the AI client and talks to the server through MCP Apps. Companion: `CLIENT-SIDE.md`.
- **Supply chain and release.** npm trusted publishing from GitHub Actions, the `.mcpb` bundle, the Hugging Face Space, dependencies. Companion: `SUPPLY-CHAIN-AND-RELEASE.md`.
- **Physical safety limits** (boiler minutes, explicit power for infrared ACs, schedules): a bypass is the highest-impact finding.

## Where findings go

- The skill writes its run **outside the repository** (default `~/security-audit-skill/gesher/run-N`). Never commit audit output, and never paste findings into a public issue, pull request, discussion or chat.
- A *confirmed* finding becomes a **private security advisory** (GitHub: Security → Advisories, or the private report form in [SECURITY.md](../../SECURITY.md)). The fix is developed in the advisory's private fork and released before anything is said in public.
- *Needs validation* items go into the same private advisory or a private note, with the exact fact still open.
- Hardening notes (defence in depth that no attack needs today) may become normal issues, written without exploit detail.

## Rules for the run

- **Sandbox only.** The skill runs target code only inside an OS sandbox with no network, an allowlisted environment and resource limits. Without one it reads source only.
- **No real devices, no real accounts.** Use the fake APIs from the tests and dummy keys. Never probe a vendor cloud, the Space or anyone's home.
- **Fix, then test.** Every confirmed finding gets a test that fails before the fix (house rule 6).
