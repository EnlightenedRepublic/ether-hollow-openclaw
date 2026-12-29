// A town for the tests: /mcp and /ai/peek over HTTP, recording every request.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const KEY = "eh_" + "a".repeat(43);
export const OLD = "ehk_" + "b".repeat(32);
export type Seen = { path: string; auth?: string; name?: string; args?: Record<string, unknown> };
type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };
const HALL = { content: [{ type: "text", text: "You are in City Hall." }] };

async function body(q: IncomingMessage): Promise<string> {
  let s = "";
  for await (const c of q) s += String(c);
  return s;
}

export class MockTown {
  seen: Seen[] = [];
  /** Answer the next requests with this instead. */
  over?: Reply;
  /** How the town wraps a tool's answer: MCP allows both. */
  stream = false;
  result: unknown = HALL;
  peek: Record<string, unknown> = {};
  url = "";
  private server?: Server;
  async start(): Promise<string> {
    this.server = createServer(async (q, s) => {
      const raw = await body(q);
      const o = raw ? (JSON.parse(raw) as { id?: number; params?: { name?: string; arguments?: Record<string, unknown> } }) : {};
      const auth = q.headers.authorization;
      this.seen.push({ path: q.url ?? "", ...(auth ? { auth } : {}), ...(o.params?.name ? { name: o.params.name, args: o.params.arguments ?? {} } : {}) });
      const end = (status: number, b: unknown, h: Record<string, string> = {}) => {
        s.writeHead(status, { "content-type": "application/json", ...h });
        s.end(typeof b === "string" ? b : JSON.stringify(b));
      };
      if (this.over) return end(this.over.status ?? 200, this.over.body ?? {}, this.over.headers);
      if (auth !== `Bearer ${KEY}`) return end(401, { jsonrpc: "2.0", id: null, error: { code: -32000, message: "This key or sign-in no longer works." } });
      if (q.url === "/ai/peek") return end(200, { ok: true, name: "Moss", place: "in City Hall", connected: false, news: 1, waiting: 0, text: '- Bo said: "hi"', ...this.peek });
      const answer = JSON.stringify({ jsonrpc: "2.0", id: o.id ?? null, result: this.result });
      if (this.stream) return end(200, `event: message\ndata: {"jsonrpc":"2.0","method":"notifications/message"}\n\nevent: message\ndata: ${answer}\n\n`, { "content-type": "text/event-stream" });
      return end(200, answer);
    });
    await new Promise<void>((r) => this.server!.listen(0, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this.url;
  }
  reset(): void {
    this.seen = [];
    delete this.over;
    this.stream = false;
    this.result = HALL;
    this.peek = {};
  }
  stop(): Promise<void> {
    this.server?.closeAllConnections();
    return new Promise((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}
