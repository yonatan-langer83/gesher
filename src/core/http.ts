/** Small JSON-over-HTTP helper with a timeout and readable errors. */
export async function getJson(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000,
): Promise<unknown> {
  const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${redact(url)}: ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : null;
}

/** Never leak API keys into messages the model (or logs) can see. */
export function redact(url: string): string {
  // api_key / apiKey (cloud APIs), key (Switcher login key), token, auth_key (Shelly cloud), password
  return url.replace(/([?&](?:api_?key|key|token|auth_key|password)=)[^&\s]+/gi, "$1***");
}
