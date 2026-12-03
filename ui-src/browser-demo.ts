/**
 * The static demo (free Hugging Face Space): Gesher runs entirely in the visitor's browser.
 * The real server code, connectors, safety rules and panel; only the devices are simulated
 * (src/demo/home.ts). Nothing is sent anywhere: the "network" is in-memory.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";
import { createServer } from "../src/server.js";
import { demoConfig, demoFetch } from "../src/demo/home.js";

const PANEL_URI = "ui://gesher/panel.html";

async function open(lang: "en" | "he"): Promise<void> {
  const frame = document.getElementById("panel") as HTMLIFrameElement;
  const status = document.getElementById("status")!;
  status.textContent = lang === "he" ? "בונים בית וירטואלי…" : "Building your virtual home…";

  const server = createServer(demoConfig(lang), { fetch: demoFetch(), dataDir: "/tmp/gesher-demo" });
  const client = new Client({ name: "gesher-demo-page", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const html = ((await client.readResource({ uri: PANEL_URI })).contents[0] as { text: string }).text;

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
for (const el of document.querySelectorAll<HTMLElement>("[data-mode]")) el.hidden ||= el.dataset.mode !== "static";
open(lang).catch((e: unknown) => {
  document.getElementById("status")!.textContent = `Error: ${e instanceof Error ? e.message : String(e)}`;
});
