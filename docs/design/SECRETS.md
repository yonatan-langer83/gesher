# Secrets: out of files, into secure storage

**Status:** policy since 3 December 2026 (Gesher 0.5.6).

## Why

AI coding agents read the files on your computer and in your projects. A plain `.env` file or a `config.json` with API keys in it is one prompt injection, one careless commit or one pasted log away from leaking. On 2 December 2026 Cloudflare bought Varlock for exactly this reason. Varlock is an open source tool that replaces loose `.env` files with a committed `.env.schema`: agents see the names, types and rules of each setting, never the values, which come from a password manager or secret store at run time.

The pattern, whatever the tool:
1. **Describe settings in a file that has no secrets** (names, types, which ones are sensitive, where to get them). Commit it.
2. **Keep the values in secure storage**: the operating system's keychain, a password manager, or a cloud secret store.
3. **Resolve them at run time** into the process that needs them, and nowhere else.
4. **Never paste a secret into a chat, a log, an issue or a commit.**

## Where Gesher's secrets go

| Secret | Best place | Also fine | Never |
|---|---|---|---|
| Sensibo and SolarEdge API keys (cloud) | The Gesher extension's settings in Claude Desktop: stored in Keychain (macOS) or Credential Manager (Windows). `config.json` says `"apiKey": "${SENSIBO_API_KEY}"`. | A password manager that injects environment variables (1Password `op run`, Bitwarden, or Varlock: `varlock run -- npx gesher`) | Plain text in `config.json`, a `.env` file, or the `env` block of `claude_desktop_config.json` |
| Switcher device keys (local network only) | `config.json` in your home folder (`~/.gesher`), never shared | – | Screenshots, issues, chats |

Gesher's part:
- **Startup warning** when `config.json` holds a cloud credential as plain text, with the fix (since 0.5.6).
- **Extension settings** for the two cloud keys, marked sensitive, so Claude Desktop keeps them in secure storage.
- **No secret in any answer:** tool results and errors redact keys (`getJson`); `GESHER_DEBUG` logs tool arguments, which never contain keys.
- **`${NAME}` values are escaped** when inserted, so an unusual key can't break the configuration.

## Rules for contributors (and all our projects)

1. No secret in code, tests, fixtures, logs or docs; tests use fake keys.
2. A project that needs settings commits a schema without values (`.env.schema` with `@sensitive`, or a documented `config.example.json` with `${NAME}` references). `.env` and real config files stay in `.gitignore`.
3. Turn on GitHub secret scanning and push protection on every repository.
4. Give AI agents names and placeholders, never values. If a secret was ever pasted into a chat or committed, rotate it.

## Sources

- [Cloudflare buys Varlock to keep AI coding agents away from secrets, The Next Web](https://thenextweb.com/news/cloudflare-varlock-secrets-ai-coding-agents) (2 Dec 2026)
- [Varlock](https://varlock.dev/)
- [Claude Desktop: sensitive extension settings use the operating system's secure storage](https://support.claude.com/en/articles/10949351)
