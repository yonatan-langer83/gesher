#!/usr/bin/env node
/**
 * gesher          start the MCP server (what Claude Desktop runs)
 * gesher setup    find devices, name them, write the config, connect Claude Desktop
 * gesher demo    a virtual home to try Gesher without devices (stdio, for an AI client)
 * gesher demo --http [port]   the web demo with the panel and a remote MCP endpoint (/mcp)
 * gesher --version
 */
const command = process.argv[2];
if (command === "setup") {
  const { main } = await import("./setup/run.js");
  await main();
} else if (command === "demo") {
  const args = process.argv.slice(3);
  if (args.includes("--http")) {
    const { startDemoServer } = await import("./demo/http.js");
    const port = Number(args[args.indexOf("--http") + 1]) || Number(process.env.PORT) || 7860;
    startDemoServer(port);
    console.error(`Gesher demo on http://localhost:${port}  (MCP endpoint: /mcp)`);
  } else {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
    const { createServer } = await import("./server.js");
    const { demoConfig, demoFetch } = await import("./demo/home.js");
    const lang = args.includes("he") || process.env.GESHER_LANG === "he" ? "he" : "en";
    const server = createServer(demoConfig(lang), { fetch: demoFetch(), dataDir: mkdtempSync(join(tmpdir(), "gesher-demo-")) });
    await server.connect(new StdioServerTransport());
    console.error("gesher demo (virtual home) running on stdio");
  }
} else if (command === "--version" || command === "-v") {
  const { VERSION } = await import("./server.js");
  console.log(VERSION);
} else {
  await import("./index.js");
}
