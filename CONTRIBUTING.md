# Contributing

Thanks for helping connect Israeli devices to AI.

## Ways to help

- **Add a connector** for a device you own: see [docs/CONNECTOR_GUIDE.md](docs/CONNECTOR_GUIDE.md).
- **Test on real hardware** and report what works (model, firmware, result).
- **Improve safety**: better limits, clearer confirmations, edge cases.
- **Docs and translations**, including Hebrew.

## How we work

1. Open or pick an issue first. One vendor per issue, so work isn't duplicated.
2. Fork, create a branch `connector/<vendor>` or `fix/<topic>`.
3. Keep pull requests small: one connector or one change.
4. `npm test` must pass. New behavior needs a test.
5. Describe in the pull request what you tested on real devices, if anything.

## Principles

- **Safety beats features.** When in doubt, make a tool `write` instead of `read`, `critical` instead of `write`.
- **Structure beats cleverness.** Follow the existing folder and naming pattern so anyone can maintain any connector.
- **Simple output.** Tools return small, named fields with units, not raw vendor payloads.
- **No secrets in code, logs or tool output.**

## Code of conduct

Be respectful and constructive. We're building something useful for everyone.
