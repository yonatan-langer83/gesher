# Cryptography: post-quantum now

**Status:** policy since 3 December 2026 (Gesher 0.5.5). Review again when NIST, the NSA or Filippo Valsorda publish fuller guidance.

## Why now

- **2 December 2026:** the NSA, CISA and the Office of the National Cyber Director said frontier AI companies disclosed discoveries that affect some cryptography in use. They called for an immediate, faster move to post-quantum cryptography, while saying the findings are not an immediate, widespread threat.
- **The same day:** Amazon, Anthropic, Apple, Cloudflare, Google, Microsoft, OpenAI and Oracle backed that call in a joint statement.
- **What experts read in it:** 256-bit elliptic curves (P-256, X25519, Ed25519) may be weaker than thought. The NIST post-quantum standards ML-KEM and ML-DSA still stand. Anthropic's lattice papers are theoretical and break nothing at real key sizes; reviewers recommend ML-KEM in a hybrid with a classical key exchange.
- **NIST's schedule (final, 27 October 2026):** quantum-vulnerable public-key algorithms (RSA, elliptic curves) are deprecated after 2030 and disallowed after 2035.

What "best" means today, in order:
1. **Key exchange:** hybrid **X25519MLKEM768** in TLS 1.3 (RFC 10024), everywhere, now. It protects traffic recorded today from being decrypted later.
2. **Signatures and certificates:** ML-DSA when the platform offers it; until then RSA-3072 or P-384, RSA-2048 only for legacy.
3. **Symmetric and hashes:** AES-256 and SHA-384/512 where there is a choice.
4. **Agility:** never hard-code an algorithm we can't swap without a release.

## Gesher's cryptography, link by link

Gesher implements no cryptography of its own. It uses the platform's TLS and the vendors' protocols.

| Link | What protects it today | Status | What we do |
|---|---|---|---|
| Gesher → Sensibo, SolarEdge clouds (API keys) | HTTPS through Node.js (OpenSSL) | Post-quantum hybrid offered when OpenSSL ≥ 3.5 (Node 22.23 ships 3.5.9); used only if the vendor's server supports TLS 1.3 with ML-KEM | Gesher warns at startup when OpenSSL is older (since 0.5.5). Ask the vendors for post-quantum TLS; rotate those API keys once they have it, since keys sent earlier may have been recorded. |
| Gesher → npm (update check) | HTTPS | Same as above; no secrets sent | Nothing more |
| Gesher → Switcher bridge | Plain HTTP on the same computer | Local only | Keep the bridge bound to this computer (`-p 127.0.0.1:8000:8000`) |
| Switcher bridge → Switcher devices | Switcher's own LAN protocol | Decided by Switcher; Gesher can't see or change it | Part of the partnership conversation: ask for a documented, current protocol |
| Gesher → Shelly devices | Plain HTTP on the local network | Local only | Turn on the device password (Shelly Gen2 digest auth) |
| Web demo (`gesher demo --http`) | No TLS of its own | Demo only, no real devices | Run it only behind a TLS 1.3 front end with X25519MLKEM768 (Hugging Face and Cloudflare already terminate TLS) |
| Hosted Gesher (planned) | – | Design stage | Required from day one: TLS 1.3 with the hybrid key exchange, no classical-only key exchange, tokens signed by the platform (no home-made signing), ML-DSA as soon as the platform offers it |
| Releases (npm trusted publishing, provenance, GitHub) | The platforms' own signatures | Outside our control | Follow npm's and GitHub's post-quantum plans |

## Rules for contributors

1. **No home-made cryptography.** Use the platform's TLS and the vendor's documented API.
2. **No classical-only key exchange in anything new.** A new cloud connector must work over TLS 1.3; note in its passport whether the vendor negotiates X25519MLKEM768.
3. **No fixed keys, no decoded vendor protocols, no stored vendor passwords** (unchanged).
4. **Secrets travel only over TLS,** and are rotated after a vendor moves to post-quantum TLS.
5. **Agility:** algorithms and TLS settings come from the platform, never pinned in code.

## Contingency: if attacks on elliptic curves or RSA get practical

Filippo Valsorda's advice after the advisory includes planning for attacks that improve over weeks or months. Gesher's plan, prepared now so nobody has to improvise:

1. **Know what is exposed.** Only the cloud links carry secrets (Sensibo and SolarEdge API keys). Local links carry no long-lived secret beyond the Shelly device password. Gesher signs nothing and runs no PKI of its own.
2. **Rotate.** Revoke and reissue the cloud API keys, the Shelly device passwords, and the maintainer's npm, GitHub and Hugging Face credentials (passkeys, SSH keys, tokens).
3. **Refuse classical-only key exchange.** Ship a release with a setting that makes the cloud connectors connect only with X25519MLKEM768 (Node's `ecdhCurve`) and refuse the vendor otherwise, with a clear message. Prepared as a plan, not built yet: today most vendors don't offer post-quantum TLS, so turning it on would cut them off.
4. **Watch the anchors we don't control:** WebPKI certificates of the vendors, Hugging Face and npm; Sigstore signatures behind npm provenance; GitHub's SSH host keys. Follow each platform's migration and rotate on their schedule.
5. **Tell users** in the release notes and both READMEs what changed and what they should rotate.

## For your own accounts

- Keep Node.js, your browser and your operating system updated: that is what turns on post-quantum TLS.
- GitHub over SSH: update OpenSSH and move to a post-quantum key type once GitHub accepts one; until then, pushing over HTTPS with `gh auth login` avoids relying on an elliptic-curve SSH key.
- Use passkeys and two-factor authentication on npm, GitHub and Hugging Face.

## Sources

- [NSA, CISA and ONCD statement, reported by CyberScoop](https://cyberscoop.com/nsa-post-quantum-cryptography-advisory/) (2 Dec 2026)
- [What to make of the NSA advisory, Filippo Valsorda](https://words.filippo.io/nsa-advisory/) (Dec 2026)
- [NIST IR 8547 final, Help Net Security](https://www.helpnetsecurity.com/2026/10/28/nist-post-quantum-cryptography-migration-roadmap/) (28 Oct 2026)
- [RFC 10024: hybrid key agreement for TLS 1.3](https://rfc-editor.org/info/rfc10024/)
- [OpenSSL 3.5: post-quantum TLS by default](https://postquantum.com/security-pqc/openssl-3-5-pqc-default/)
