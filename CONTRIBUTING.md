# Contributing

English | [עברית](CONTRIBUTING.he.md)

Thanks for helping connect devices to AI, safely.

## Ways to help

- **Add a connector** for a device you own: [docs/CONNECTOR_GUIDE.md](docs/CONNECTOR_GUIDE.md).
- **Test on your device** and send a device test report: 15 minutes, read-only recording, credit in the provider's passport: [docs/TESTING.md](docs/TESTING.md).
- **Review Hebrew** (or add a language): [docs/I18N.md](docs/I18N.md). Native-speaker reviews are especially welcome.
- **Improve safety**: better limits, clearer confirmations, edge cases.

## How we work

1. **Claim first.** Open or pick an issue and comment that you're on it. One vendor per issue, so work isn't duplicated. If a claim is older than 7 days with no pull request, ask before taking over.
2. Fork, then create a branch `connector/<vendor>` or `fix/<topic>`.
3. Keep pull requests small: one connector or one change.
4. `npm test` must pass. New behavior needs a test that fails without it.
5. Fill in the pull request template: goal, plan, bounded change, evidence, what you did not check, open questions. Never weaken, skip or delete a test to get green.

AI-assisted contributions are welcome under the same rules: see [AGENTS.md](AGENTS.md).

## Principles

- **Safety beats features.** When in doubt, `write` instead of `read`, `critical` instead of `write`.
- **Structure beats cleverness.** Follow the folder and naming pattern, so anyone can maintain any connector.
- **Bilingual by default.** Every message in English and Hebrew; every doc with its Hebrew twin.
- **Simple output.** Small, named fields with units, not raw vendor payloads.
- **No secrets** in code, logs or tool output.

## Code of conduct

Be respectful and constructive. We're building something useful for everyone.
