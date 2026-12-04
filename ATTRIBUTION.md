# Attribution and translation status

| Language | File | Written by | Native-speaker review |
|---|---|---|---|
| English (source) | `locales/en/messages.tsv` | Yonatan Langer, AI-assisted | n/a |
| Hebrew | `locales/he/messages.tsv` | Yonatan Langer, AI-assisted | **Pending.** Reviewers welcome: open a pull request or comment on the review issue. |
| Hebrew docs | `README.he.md`, `CONTRIBUTING.he.md`, `docs/CONNECTOR_GUIDE.he.md`, `docs/STYLE-he.md`, `docs/RUN-WINDOWS.he.md`, `docs/design/PERMISSIONS.he.md`, `docs/ONBOARDING.he.md`, `docs/TESTING.he.md`, Hebrew parts of `ui/demo.html`, Hebrew sections of `providers/*/knowledge.md`, `panel.*`, `setup.*`, `error.*` and `tool.*` rows in `locales/he/messages.tsv` | Yonatan Langer, AI-assisted | **Pending.** |

When you add or change translated text, add or update a row here and say whether a native speaker has reviewed it.

## Third-party projects

- Switcher support talks to [switcher_webapi](https://github.com/TomerFi/switcher_webapi) by Tomer Figenblat (MIT), which builds on [aioswitcher](https://github.com/TomerFi/aioswitcher). No code is copied; it runs as a separate service.
- Vendor names are used only to say which devices are supported. This project is not affiliated with any vendor.
- The security-audit skill in `.cursor/skills/security-audit/` is copied unchanged from [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill) `skills/security-audit/` at commit `c1c8a8c1471069fb0e188eeaff69b8e8db6564a8` (MIT). The upstream copyright and permission notice is `.cursor/skills/security-audit/LICENSE`.
