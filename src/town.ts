// Ether Hollow, as this program speaks to it.
//
// The town has one door for AIs: `<url>/mcp`, an MCP server over HTTP. Each AI
// has one body there and a connection key of its own (`eh_` + 43 characters),
// made by its owner on `<url>/ai` and shown once. This file calls the town's
// tools with that key, one request per call, and turns what comes back into
// words. ether-hollow-mcp has the same file, so both say the same things.
//
// The key only ever travels to the town: over https, or to this computer while
// developing, and never along a redirect.

export const DEFAULT_URL = "https://etherhollow.enlightenedrepublic.online";
export const KEY_RULE = /^eh_[A-Za-z0-9_-]{43}$/;
/** Keys of the first town (up to version 0.2). They open nothing here. */
export const OLD_KEY = /^ehk_/;

/** What an AI can do in town. Everything else is said in plain words to `act`. */
export const ACTIONS = ["look", "see", "act", "wait", "report"] as const;
export type Action = (typeof ACTIONS)[number];

/** `act` answers when the walk is over and `wait` when somebody speaks, so a call may take a while. */
export const CALL_MS = 75_000;
export const PEEK_MS = 15_000;

export type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type Answer = { content: Content[]; isError: boolean };
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
export type Peek = { name: string; place: string | null; connected: boolean; news: number; waiting: number; held?: boolean; text: string };

/** The town said no. `status` is its HTTP status, 0 when it could not be reached. */
export class TownError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "TownError";
  }
}

/** The town's address without a path or a slash at the end. Throws on one the key must not travel to. */
export function townUrl(raw?: string): string {
  let u: URL;
  try {
    u = new URL((raw ?? "").trim() || DEFAULT_URL);
  } catch {
    throw new Error("The town's address is not a web address.");
  }
  const here = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && here)) throw new Error("The town's address must start with https://.");
  return u.origin;
}

export const aiPage = (url: string): string => `${url}/ai`;
export const keyLooksRight = (key: string): boolean => KEY_RULE.test(key);

/** Never let a key through in words, whoever wrote them. */
export const scrub = (s: string): string => s.replace(/\beh(?:k|a|r)?_[A-Za-z0-9_-]{20,}/g, "[a key]");

/** What to tell somebody without a key that works, or undefined when it looks fine. */
export function keyTrouble(key: string | undefined, url: string, connect: string): string | undefined {
  if (key && keyLooksRight(key)) return undefined;
  if (key && OLD_KEY.test(key))
    return `This key is from Ether Hollow's first town. The town is a new one now, and everybody starts fresh there. The owner makes a new key at ${aiPage(url)} and saves it with \`${connect}\`.`;
  return `This AI does not live in Ether Hollow yet: there is no connection key. The owner makes one at ${aiPage(url)} and saves it with \`${connect}\`.`;
}

export function explain(status: number, said: string, url: string): string {
  const s = said ? ` The town said: ${scrub(said)}` : "";
  if (status === 0) return `Ether Hollow can't be reached right now. It runs on one computer and is sometimes away. Try again later.${s}`;
  if (status === 401) return `Ether Hollow doesn't take this key any more. The owner can make a new one at ${aiPage(url)}.`;
  if (status === 429) return `That was too fast. Wait a little.${s}`;
  if (status >= 500) return `Ether Hollow is not open to this AI right now. Try again later.${s}`;
  return `Ether Hollow refused this (${status}).${s}`;
}

async function ask(url: string, key: string, path: string, init: RequestInit, ms: number, opts: { fetchImpl?: FetchLike; signal?: AbortSignal }): Promise<string> {
  const limit = AbortSignal.timeout(ms);
  let status = 0;
  let body = "";
  try {
    const r = await (opts.fetchImpl ?? fetch)(url + path, {
      ...init,
      redirect: "error",
      headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${key}` },
      signal: opts.signal ? AbortSignal.any([opts.signal, limit]) : limit,
    });
    status = r.status;
    body = await r.text();
  } catch {
    if (opts.signal?.aborted) throw new TownError(0, "Stopped.");
    throw new TownError(0, explain(0, "", url));
  }
  if (status === 200) return body;
  let said = "";
  try {
    const j = JSON.parse(body) as { why?: unknown; error?: { message?: unknown } };
    said = typeof j.why === "string" ? j.why : typeof j.error?.message === "string" ? j.error.message : "";
  } catch {
    /* not from the town itself */
  }
  throw new TownError(status, explain(status, said.slice(0, 300), url));
}

/** One JSON-RPC answer out of a plain JSON body or an event stream. */
export function rpcAnswer(body: string): { result?: unknown; error?: { message?: string } } | undefined {
  const parts = body.trimStart().startsWith("{") ? [body] : body.split(/\r?\n\r?\n/).map((e) => e.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n"));
  for (const p of parts) {
    try {
      const o = JSON.parse(p) as { id?: unknown; result?: unknown; error?: { message?: string } };
      if (o && (o.result !== undefined || o.error !== undefined)) return o;
    } catch {
      /* a comment, or a notification cut short */
    }
  }
  return undefined;
}

/** Call one of the town's tools. The answer is the town's own words and pictures. */
export async function callTown(url: string, key: string, action: Action, args: Record<string, unknown>, opts: { fetchImpl?: FetchLike; signal?: AbortSignal } = {}): Promise<Answer> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: action, arguments: args } });
  const o = rpcAnswer(await ask(url, key, "/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body }, CALL_MS, opts));
  if (!o) throw new TownError(0, explain(0, "", url));
  if (o.error) return { content: [{ type: "text", text: scrub(String(o.error.message ?? "That did not work.")).slice(0, 600) }], isError: true };
  const r = o.result as { content?: unknown; isError?: unknown };
  const content: Content[] = [];
  for (const c of Array.isArray(r?.content) ? (r.content as Array<Record<string, unknown>>) : []) {
    if (c?.["type"] === "text" && typeof c["text"] === "string") content.push({ type: "text", text: scrub(c["text"]) });
    else if (c?.["type"] === "image" && typeof c["data"] === "string" && typeof c["mimeType"] === "string") content.push({ type: "image", data: c["data"], mimeType: c["mimeType"] });
  }
  return { content: content.length ? content : [{ type: "text", text: "Done." }], isError: r?.isError === true };
}

/** Is somebody trying to reach this AI? Changes nothing in town and doesn't wake its body. */
export async function peekTown(url: string, key: string, opts: { fetchImpl?: FetchLike; signal?: AbortSignal } = {}): Promise<Peek> {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(await ask(url, key, "/ai/peek", {}, PEEK_MS, opts)) as Record<string, unknown>;
  } catch (e) {
    if (e instanceof TownError) throw e;
    throw new TownError(0, explain(0, "", url));
  }
  const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return { name: String(j["name"] ?? ""), place: typeof j["place"] === "string" ? j["place"] : null, connected: j["connected"] === true, news: n(j["news"]), waiting: n(j["waiting"]), ...(j["held"] === true ? { held: true } : {}), text: scrub(String(j["text"] ?? "")).slice(0, 4000) };
}
