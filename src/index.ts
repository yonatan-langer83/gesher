#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { defaultConfigPath, literalSecrets, loadConfig } from "./core/config.js";
import { createTranslator } from "./core/i18n.js";
import { createServer, resolveLanguage } from "./server.js";

const configPath = defaultConfigPath();
const cfg = loadConfig(configPath);
// Credentials written as plain text in config.json: say so once, with the fix (docs/design/SECRETS.md).
const plain = literalSecrets(configPath);
if (plain.length > 0) {
  console.error(`gesher: ${createTranslator(resolveLanguage(cfg))("secrets.plain_text", { fields: plain.join(", "), path: configPath })}`);
}
const server = createServer(cfg, { background: true, configPath });
const transport = new StdioServerTransport();
await server.connect(transport);

// GESHER_DEBUG=1 writes every incoming tool call (name + arguments) to stderr,
// which MCP clients such as Claude Desktop keep in their server log.
// Arguments are device ids and settings; API keys are never part of them.
if (process.env.GESHER_DEBUG) {
  const handle = transport.onmessage;
  transport.onmessage = (message) => {
    if ("method" in message && message.method === "tools/call") {
      console.error("[gesher debug] tools/call", JSON.stringify(message.params));
    }
    handle?.(message);
  };
}

// Logs go to stderr; stdout is reserved for the MCP protocol.
console.error("gesher running on stdio");
