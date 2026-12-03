import { UserError } from "./types.js";

/**
 * The device, bridge or cloud didn't answer at all (off, asleep, wrong address, other network).
 * Connectors may catch it to add a vendor hint (e.g. "is Docker running?").
 */
export class UnreachableError extends UserError {
  constructor(readonly host: string) {
    super("error.unreachable", { host });
  }
}

/** Small JSON-over-HTTP helper with a timeout and readable errors. */
export async function getJson(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    // Network-level failure ("fetch failed", refused, timeout): no answer to show, only where we tried.
    throw new UnreachableError(new URL(url).host);
  }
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
