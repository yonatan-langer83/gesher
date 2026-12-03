import { existsSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { defaultConfigPath } from "../core/config.js";
import { createTranslator } from "../core/i18n.js";
import { discoverSwitchers } from "./switcher-discovery.js";
import { runSetup } from "./wizard.js";

/** Claude Desktop's config file on this computer. */
export function claudeDesktopConfigPath(os = platform(), env = process.env, home = homedir()): string | null {
  if (os === "win32") return env.APPDATA ? join(env.APPDATA, "Claude", "claude_desktop_config.json") : null;
  if (os === "darwin") return join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json");
  if (os === "linux") return join(home, ".config", "Claude", "claude_desktop_config.json");
  return null;
}

/**
 * How Claude Desktop should start Gesher: from the npm package (npx), or from this folder when
 * it's a git checkout (people who build from source). On Windows, npx is started through cmd.
 */
export function serverCommand(os = platform()): { command: string; args: string[] } {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  if (existsSync(join(root, ".git"))) return { command: process.execPath, args: [join(root, "dist", "src", "index.js")] };
  // @latest: Claude Desktop starts the newest release, not an old copy cached by npx.
  return os === "win32" ? { command: "cmd", args: ["/c", "npx", "-y", "gesher@latest"] } : { command: "npx", args: ["-y", "gesher@latest"] };
}

/**
 * Line input that never loses answers: lines typed (or pasted, or piped) while Gesher is busy
 * searching the network are queued for the next question. At the end of input, a question gets
 * its default, as if Enter was pressed.
 */
function lineReader() {
  const rl = createInterface({ input: process.stdin });
  const queue: string[] = [];
  const waiting: ((line: string | null) => void)[] = [];
  let closed = false;
  rl.on("line", (line) => (waiting.length ? waiting.shift()!(line) : queue.push(line)));
  rl.on("close", () => {
    closed = true;
    while (waiting.length) waiting.shift()!(null);
  });
  const next = () => {
    // In a terminal, only answers typed after the question count: lines pasted earlier (for example
    // the next commands of a guide) are dropped instead of becoming names. Piped input keeps its order.
    if (process.stdin.isTTY) queue.length = 0;
    return queue.length ? Promise.resolve<string | null>(queue.shift()!) : closed ? Promise.resolve(null) : new Promise<string | null>((r) => waiting.push(r));
  };
  return { next, close: () => rl.close() };
}

export async function main(): Promise<void> {
  const input = lineReader();
  try {
    await runSetup({
      io: {
        ask: async (q, fallback) => {
          process.stdout.write(fallback ? `${q} [${fallback}]: ` : `${q}: `);
          const line = await input.next();
          if (line === null) process.stdout.write("\n");
          const a = line ?? "";
          return a.trim() === "" && fallback !== undefined ? fallback : a;
        },
        say: (s) => console.log(s),
      },
      translator: (lang) => createTranslator(lang),
      discover: () => discoverSwitchers(8000),
      fetch,
      configPath: defaultConfigPath(),
      claudeConfigPath: claudeDesktopConfigPath(),
      serverCommand: serverCommand(),
      updates: async () => {
        const { VERSION } = await import("../server.js");
        const r = await fetch("https://registry.npmjs.org/gesher/latest", { signal: AbortSignal.timeout(3000) });
        const latest = ((await r.json()) as { version?: string }).version;
        return latest ? { current: VERSION, latest, fromSource: serverCommand().command === process.execPath } : undefined;
      },
    });
  } finally {
    input.close();
  }
}
