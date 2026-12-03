#!/usr/bin/env node
/**
 * gesher          start the MCP server (what Claude Desktop runs)
 * gesher setup    find devices, name them, write the config, connect Claude Desktop
 * gesher --version
 */
const command = process.argv[2];
if (command === "setup") {
  const { main } = await import("./setup/run.js");
  await main();
} else if (command === "--version" || command === "-v") {
  const { VERSION } = await import("./server.js");
  console.log(VERSION);
} else {
  await import("./index.js");
}
