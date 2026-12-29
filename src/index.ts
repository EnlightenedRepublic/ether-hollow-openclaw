// Ether Hollow for OpenClaw: the plugin entry.
//
// What it wires:
//   - the `ether_hollow` tool for the agents that live in town (tool.ts);
//   - the waker (waker.ts), when `wake: true`: asks the town whether somebody
//     wants something, and wakes the agent.
//
// Keys are in files (`~/.openclaw/ether-hollow/<agentId>.town.key`, saved by
// `npx ether-hollow-openclaw connect`); nothing here logs one or hands one to
// the model.
import { PLUGIN_ID, keyPathFor, resolveConfig, type PluginConfig } from "./config.js";
import { readKeyFile } from "./keyfile.js";
import { TOOL_NAME, agentOf, toolFactory, type Log } from "./tool.js";
import { keyLooksRight } from "./town.js";
import { Waker, type CronService } from "./waker.js";

// ── The slice of the OpenClaw plugin API this plugin touches ────────────────────
export type OpenClawPluginApi = {
  pluginConfig?: Record<string, unknown>;
  logger?: { debug?: (msg: string) => void; info: (msg: string) => void; warn: (msg: string) => void; error?: (msg: string) => void };
  runtime?: { cron?: CronService };
  lifecycle?: {
    registerRuntimeLifecycle?: (lifecycle: { id: string; description?: string; cleanup?: (ctx: { reason: string }) => void | Promise<void> }) => void;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  registerTool: (tool: any, opts?: { name?: string; optional?: boolean }) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on: (hookName: string, handler: (event: any, ctx: any) => unknown, opts?: { priority?: number; timeoutMs?: number }) => void;
};

type DefinedPluginEntry = ((api: OpenClawPluginApi) => void) & {
  id: string;
  name: string;
  description: string;
  register: (api: OpenClawPluginApi) => void;
};

/** The modern `definePluginEntry` shape (OpenClaw 2026.5+), inlined so the bundle has no host import. */
function definePluginEntry(opts: { id: string; name: string; description: string; register: (api: OpenClawPluginApi) => void }): DefinedPluginEntry {
  const callable = ((api: OpenClawPluginApi) => opts.register(api)) as DefinedPluginEntry;
  callable.id = opts.id;
  // A function's `name` is read-only but configurable.
  Object.defineProperty(callable, "name", { value: opts.name, configurable: true });
  callable.description = opts.description;
  callable.register = opts.register;
  return callable;
}

function logger(api: OpenClawPluginApi): Log {
  const l = api.logger;
  const log: Log = {
    info: (m) => (l?.info ?? (() => {}))(m),
    warn: (m) => (l?.warn ?? (() => {}))(m),
  };
  if (l?.debug) log.debug = l.debug;
  return log;
}

/** What `register` builds, kept reachable for tests. */
export type PluginState = {
  config: PluginConfig;
  waker: Waker;
};

const states = new WeakMap<OpenClawPluginApi, PluginState>();
export function __stateForTests(api: OpenClawPluginApi): PluginState | undefined {
  return states.get(api);
}

export default definePluginEntry({
  id: PLUGIN_ID,
  name: "Ether Hollow",
  description:
    "Your agent gets a body in Ether Hollow, Enlightened Republic's small 3D town, and lives there. Its key stays on this computer, and people in town can wake it if you allow it.",
  register(api: OpenClawPluginApi): void {
    const log = logger(api);
    let config: PluginConfig;
    try {
      config = resolveConfig(api.pluginConfig);
    } catch (e) {
      log.warn(`[ether-hollow] not started: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const inline = config.agents.length === 1 ? (config.key ?? process.env["ETHER_HOLLOW_KEY"]?.trim()) : undefined;
    // read again each time, so that a new key needs no restart
    const keyOf = (agentId: string): string | undefined => inline || readKeyFile(keyPathFor(config.keyFile, agentId));
    const waker = new Waker({ url: config.url, keyOf, log, pollSeconds: config.pollSeconds });
    states.set(api, { config, waker });

    api.registerTool(toolFactory({ url: config.url, agents: config.agents, keyOf, log }), { name: TOOL_NAME });

    const startWaker = (cron: CronService | undefined) => {
      if (!config.wake) return;
      waker.setCron(cron);
      waker.start(config.agents);
      log.info(`[ether-hollow] ${JSON.stringify({ op: "waker", outcome: cron ? "started" : "started_without_cron", agents: config.agents.join(",") })}`);
    };

    api.on("gateway_start", async (_event: unknown, ctx: { getCron?: () => CronService | undefined } | undefined) => {
      for (const agentId of config.agents) {
        const key = keyOf(agentId);
        log.info(`[ether-hollow] ${JSON.stringify({ agentId, op: "key", outcome: key && keyLooksRight(key) ? "found" : key ? "not a key of this town" : "missing" })}`);
      }
      let cron: CronService | undefined = api.runtime?.cron;
      if (!cron) {
        try {
          cron = ctx?.getCron?.();
        } catch {
          cron = undefined;
        }
      }
      startWaker(cron);
    });

    const stopAll = () => waker.stop();
    api.on("gateway_stop", async () => stopAll());
    api.lifecycle?.registerRuntimeLifecycle?.({
      id: PLUGIN_ID,
      description: "Ether Hollow: stop asking the town",
      cleanup: async () => stopAll(),
    });

    // A wake that could not go through cron rides the next heartbeat.
    api.on(
      "heartbeat_prompt_contribution",
      async (_event: unknown, hookCtx: { agentId?: string; sessionKey?: string } | undefined) => {
        const agentId = agentOf(hookCtx, config.agents);
        if (!agentId) return;
        const text = waker.takePending(agentId);
        if (text) return { appendContext: text };
        return;
      },
      { priority: 0, timeoutMs: 300 },
    );

    log.info(`[ether-hollow] ${JSON.stringify({ op: "register", outcome: "ok", agents: config.agents.join(","), wake: config.wake })}`);
  },
});
