/**
 * In-memory stand-in for node:fs in the browser demo. Gesher's own files (locales, the panel page,
 * the MCP Apps library) are embedded at build time under /pkg; anything Gesher writes (schedule
 * notes, renames) lives in memory for this page only.
 */
// @ts-expect-error filled in by the build (esbuild define)
const embedded: Record<string, string> = __GESHER_FILES__;
const files = new Map<string, string>(Object.entries(embedded));
const dirs = () => new Set([...files.keys()].flatMap((p) => p.split("/").slice(1, -1).map((_, i, a) => "/" + a.slice(0, i + 1).join("/"))));
const enoent = (p: string) => Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });

export function readFileSync(p: string): string {
  const v = files.get(String(p));
  if (v === undefined) throw enoent(p);
  return v;
}
export function writeFileSync(p: string, data: string | Uint8Array): void {
  files.set(String(p), typeof data === "string" ? data : new TextDecoder().decode(data));
}
export function existsSync(p: string): boolean {
  return files.has(String(p)) || dirs().has(String(p));
}
export function readdirSync(p: string): string[] {
  const prefix = String(p).replace(/\/$/, "") + "/";
  if (!dirs().has(String(p).replace(/\/$/, ""))) throw enoent(p);
  return [...new Set([...files.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length).split("/")[0]!))];
}
export function renameSync(a: string, b: string): void {
  writeFileSync(b, readFileSync(a));
  files.delete(a);
}
export function mkdirSync(): void {}
export function rmSync(p: string): void {
  for (const k of [...files.keys()]) if (k === p || k.startsWith(p + "/")) files.delete(k);
}
let n = 0;
export function mkdtempSync(prefix: string): string {
  return `${prefix}${++n}`;
}
export default { readFileSync, writeFileSync, existsSync, readdirSync, renameSync, mkdirSync, rmSync, mkdtempSync };
