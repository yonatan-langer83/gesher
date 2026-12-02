#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./core/config.js";
import { createServer } from "./server.js";

const server = createServer(loadConfig());
await server.connect(new StdioServerTransport());
// Logs go to stderr; stdout is reserved for the MCP protocol.
console.error("il-home-mcp running on stdio");
