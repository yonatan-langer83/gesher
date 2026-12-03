/**
 * Browser host for the demo page: connects to the demo's own MCP endpoint, opens the Gesher panel
 * tool, and shows the panel exactly as an AI client (Claude, ChatGPT) would: in a sandboxed frame,
 * talking only through the MCP Apps bridge. Bundled with esbuild into ui/demo-host.js.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

const PANEL_URI = "ui://gesher/panel.html";

async function open(lang: "en" | "he"): Promise<void> {
  const frame = document.getElementById("panel") as HTMLIFrameElement;
  const status = document.getElementById("status")!;
  status.textContent = lang === "he" ? "בונים בית וירטואלי…" : "Building your virtual home…";

  const client = new Client({ name: "gesher-demo-page", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`/mcp?lang=${lang}`, location.href)));
  const resource = await client.readResource({ uri: PANEL_URI });
  const html = (resource.contents[0] as { text: string }).text;

  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const bridge = new AppBridge(
    client,
    { name: "Gesher demo", version: "1" },
    { serverTools: {}, openLinks: {}, logging: {} },
    { hostContext: { theme: dark ? "dark" : "light", displayMode: "inline", availableDisplayModes: ["inline"], locale: lang } },
  );
  bridge.onsizechange = ({ height }) => {
    if (height) frame.style.height = `${Math.max(420, Math.ceil(height) + 8)}px`;
  };
  bridge.oninitialized = async () => {
    const result = await client.callTool({ name: "gesher_panel", arguments: {} });
    await bridge.sendToolResult(result as Parameters<typeof bridge.sendToolResult>[0]);
    status.textContent = "";
  };
  frame.srcdoc = html;
  await new Promise((r) => frame.addEventListener("load", r, { once: true }));
  await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
}

const lang = (new URLSearchParams(location.search).get("lang") ?? (navigator.language.startsWith("he") ? "he" : "en")) as "en" | "he";
document.documentElement.lang = lang;
document.documentElement.dir = lang === "he" ? "rtl" : "ltr";
for (const el of document.querySelectorAll<HTMLElement>("[data-lang]")) el.hidden = el.dataset.lang !== lang;
for (const el of document.querySelectorAll<HTMLElement>("[data-mode]")) el.hidden ||= el.dataset.mode !== "server";
for (const el of document.querySelectorAll(".mcp-url")) el.textContent = new URL("/mcp", location.href).href;
open(lang).catch((e: unknown) => {
  document.getElementById("status")!.textContent = `Error: ${e instanceof Error ? e.message : String(e)}`;
});
