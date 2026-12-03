/**
 * Post-quantum readiness of the TLS stack Gesher runs on (docs/design/CRYPTOGRAPHY.md).
 *
 * Gesher sends cloud API keys (Sensibo, SolarEdge) over HTTPS through Node's fetch. Node's TLS is
 * OpenSSL; from OpenSSL 3.5 on, a TLS 1.3 client offers the hybrid X25519MLKEM768 key exchange by
 * default, so traffic recorded today can't be decrypted later by a quantum computer. Older OpenSSL
 * offers classical key exchange only. Gesher does not pick algorithms itself: it checks the
 * platform and says so when it is too old.
 */

/** "3.5.9" or "3.0.15+quic" → [3, 5, 9]. */
function parts(version: string): number[] {
  return (version.match(/^\d+(\.\d+)*/)?.[0] ?? "0").split(".").map(Number);
}

/** True when this OpenSSL offers the post-quantum hybrid key exchange by default (3.5 or later). */
export function pqTlsByDefault(openssl: string | undefined = process.versions.openssl): boolean {
  if (!openssl) return false;
  const [major = 0, minor = 0] = parts(openssl);
  return major > 3 || (major === 3 && minor >= 5);
}
