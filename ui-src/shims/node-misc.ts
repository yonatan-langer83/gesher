/** Small stand-ins for node:os, node:url and node:module in the browser demo. */
export const tmpdir = () => "/tmp";
export const homedir = () => "/home";
export const platform = () => "browser";
/** Every Gesher module "lives" in /pkg/dist/src, so file lookups land in the embedded /pkg tree. */
export const fileURLToPath = () => "/pkg/dist/src/browser.js";
export const pathToFileURL = (p: string) => new URL(`file://${p}`);
export const createRequire = () => ({ resolve: () => "/pkg/vendor/app-with-deps.js" });
export default { tmpdir, homedir, platform, fileURLToPath, pathToFileURL, createRequire };
