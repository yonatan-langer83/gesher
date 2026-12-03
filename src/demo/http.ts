import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { createServer } from "../server.js";
import { demoConfig, demoFetch } from "./home.js";

/**
 * The public demo (Hugging Face Space): a web page with the real Gesher panel, and an MCP endpoint
 * (/mcp) that any AI client can connect to. Every visitor / session gets its own virtual home,
 * which disappears after 30 minutes without use. No real devices, no accounts, nothing stored.
 */

const IDLE_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 300;
const MAX_BODY = 256 * 1024;

interface Session {
  transport: StreamableHTTPServerTransport;
  dataDir: string;
  lastUsed: number;
}

function root(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "..", "..", ".."); // dist/src/demo -> package root
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : undefined;
}

export function startDemoServer(port: number, host = "0.0.0.0"): Server {
  const sessions = new Map<string, Session>();
  const page = (file: string) => readFileSync(join(root(), "ui", file), "utf8");

  const sweep = setInterval(() => {
    const t = Date.now();
    for (const [id, s] of sessions) {
      if (t - s.lastUsed > IDLE_MS) {
        void s.transport.close();
        rmSync(s.dataDir, { recursive: true, force: true });
        sessions.delete(id);
      }
    }
  }, 60_000);
  sweep.unref();

  const server = createHttpServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? "/", "http://demo");
      res.setHeader("X-Content-Type-Options", "nosniff");

      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(page("demo.html"));
        return;
      }
      if (req.method === "GET" && url.pathname === "/demo-host.js") {
        res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "max-age=300" });
        res.end(page("demo-host.js"));
        return;
      }
      if (req.method === "GET" && url.pathname === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, sessions: sessions.size }));
        return;
      }
      if (url.pathname !== "/mcp") {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("Not found");
        return;
      }

      const sid = req.headers["mcp-session-id"];
      const existing = typeof sid === "string" ? sessions.get(sid) : undefined;
      if (existing) {
        existing.lastUsed = Date.now();
        const body = req.method === "POST" ? await readBody(req) : undefined;
        await existing.transport.handleRequest(req, res, body);
        return;
      }
      if (req.method !== "POST") {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "No session: start with initialize" }, id: null }));
        return;
      }
      const body = await readBody(req);
      if (!isInitializeRequest(body)) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Unknown or expired session: initialize again" }, id: null }));
        return;
      }
      if (sessions.size >= MAX_SESSIONS) {
        res.writeHead(503, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "The demo is busy, try again in a few minutes" }, id: null }));
        return;
      }

      // A new visitor: a fresh virtual home in their language.
      const lang = url.searchParams.get("lang") === "he" ? "he" : "en";
      const dataDir = mkdtempSync(join(tmpdir(), "gesher-demo-"));
      const mcp = createServer(demoConfig(lang), { fetch: demoFetch(), dataDir });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => void sessions.set(id, { transport, dataDir, lastUsed: Date.now() }),
      });
      transport.onclose = () => {
        if (transport.sessionId) sessions.delete(transport.sessionId);
        rmSync(dataDir, { recursive: true, force: true });
      };
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      if (!res.headersSent) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: e instanceof Error ? e.message : "Bad request" }, id: null }));
      }
    }
  });
  server.listen(port, host);
  return server;
}
