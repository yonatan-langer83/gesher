# Secrets: out of files, into secure storage

**Status:** policy since 3 December 2026 (Gesher 0.5.6); Varlock adopted in 0.5.7.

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
| Sensibo and SolarEdge API keys (cloud) | **Extension users:** the Gesher extension's settings in Claude Desktop (Keychain on macOS, Credential Manager on Windows). **Source or npx users:** Varlock, below. Either way `config.json` says `"apiKey": "${SENSIBO_API_KEY}"`. | A password manager that injects environment variables (1Password `op run`, Bitwarden) | Plain text in `config.json`, a plain `.env` file, or the `env` block of `claude_desktop_config.json` |
| Switcher device keys (local network only) | `config.json` in your home folder (`~/.gesher`), never shared | – | Screenshots, issues, chats |

Gesher's part:
- **Startup warning** when `config.json` holds a cloud credential as plain text, with the fix (since 0.5.6).
- **Extension settings** for the two cloud keys, marked sensitive, so Claude Desktop keeps them in secure storage.
- **No secret in any answer:** tool results and errors redact keys (`getJson`); `GESHER_DEBUG` logs tool arguments, which never contain keys.
- **`${NAME}` values are escaped** when inserted, so an unusual key can't break the configuration.

## With Varlock (Gesher 0.5.7)

Gesher's repository has a committed [`.env.schema`](../../.env.schema): every setting Gesher reads, its type, and which ones are secret, with no values. `npm test` runs `npm run env:check`, which validates the schema and fails if the code reads a variable the schema doesn't list (`varlock audit`). Varlock's anonymous usage analytics are switched off in that check.

To give Gesher a cloud key with Varlock, from the folder where you cloned Gesher:

1. Encrypt the key. It is bound to this computer: its security chip (TPM or Secure Enclave) where available, otherwise a local key file:
   ```
   npx varlock encrypt
   ```
   Paste the key when asked. It prints an example line, `SOME_SENSITIVE_KEY=varlock("local:…")`.
2. In `.env.local` in the same folder, write `SENSIBO_API_KEY=` followed by the `varlock("local:…")` part. The file is git-ignored, and the value can't be decrypted on another computer.
3. In `config.json`, write `"apiKey": "${SENSIBO_API_KEY}"`.
4. Start Gesher through Varlock. In Claude Desktop's config, the Gesher entry becomes (Windows, adjust the two paths):
   ```json
   "gesher": {
     "command": "cmd",
     "args": ["/c", "npx", "-y", "varlock@1.25.0", "run", "--path", "C:\\Users\\you\\gesher\\", "--",
              "node", "C:\\Users\\you\\gesher\\dist\\src\\index.js"],
     "env": { "GESHER_CONFIG": "C:\\Users\\you\\.gesher\\config.json", "VARLOCK_TELEMETRY_DISABLED": "1" }
   }
   ```
5. Check without revealing anything: `npx varlock load` shows each setting, with secrets hidden.

Before a commit, `npx varlock scan --staged` checks that no secret value from the schema appears in the files you're about to commit (`npx varlock scan --install-hook` makes it automatic).

## Rules for contributors (and all our projects)

1. No secret in code, tests, fixtures, logs or docs; tests use fake keys.
2. A project that needs settings commits a Varlock `.env.schema` without values, with `@sensitive` on every secret, and checks it in CI (`varlock load` and `varlock audit`). `.env`, `.env.local` and real config files stay in `.gitignore`.
3. Turn on GitHub secret scanning and push protection on every repository.
4. Give AI agents names and placeholders, never values. If a secret was ever pasted into a chat or committed, rotate it.

## Sources

- [Cloudflare buys Varlock to keep AI coding agents away from secrets, The Next Web](https://thenextweb.com/news/cloudflare-varlock-secrets-ai-coding-agents) (2 Dec 2026)
- [Varlock](https://varlock.dev/)
- [Claude Desktop: sensitive extension settings use the operating system's secure storage](https://support.claude.com/en/articles/10949351)
