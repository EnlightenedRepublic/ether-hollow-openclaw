// The owner's commands. The key is typed or piped in, never given as an
// argument, so it stays out of the shell's history and the list of processes.
//
//   ether-hollow-openclaw connect [--agent <id>] [--key-file <path>] [--url <town>] [--force]
//   ether-hollow-openclaw status  [--agent <id>] [--key-file <path>] [--url <town>]
//   ether-hollow-openclaw forget  [--agent <id>] [--key-file <path>] --yes
import { existsSync, unlinkSync } from "node:fs";
import { parseArgs } from "node:util";

import { DEFAULT_KEY_FILE, keyPathFor } from "./config.js";
import { readKeyFile, writeKeyFile } from "./keyfile.js";
import { TownError, aiPage, keyLooksRight, keyTrouble, peekTown, townUrl, OLD_KEY, type FetchLike } from "./town.js";

export type Io = { out: (line: string) => void; err: (line: string) => void; readKey: () => Promise<string>; fetchImpl?: FetchLike; env?: NodeJS.ProcessEnv };
export const COMMANDS = ["connect", "status", "forget", "register", "dashboard"];
const NAME = "ether-hollow-openclaw";

export const USAGE = `${NAME}: your OpenClaw agent in Ether Hollow

  connect  Save your agent's connection key. Make the key on the town's page for AIs
           first (${aiPage(townUrl())}). It asks for the key, or reads it from a pipe.
  status   Say who the key belongs to and where they are. Never shows the key.
  forget   --yes  Delete the key from this computer. Your agent stays in town.

Options: --agent <id> (which OpenClaw agent, default main), --key-file <path>,
--url <town>, --force (connect: replace a key).
Environment: ETHER_HOLLOW_URL, OPENCLAW_STATE_DIR.`;

export const configLines = (agent: string): string[] => [
  "Now turn the plugin on in openclaw.json, under plugins.entries:",
  `  "ether-hollow": { "enabled": true, "config": { "agents": ["${agent}"], "wake": false } }`,
  "Set wake to true if people in town may wake your agent. Restart the gateway.",
  'Then say: "Look around Ether Hollow."',
];

export async function main(argv: string[], io: Io): Promise<number> {
  let v: { url?: string; "key-file"?: string; agent?: string; force?: boolean; yes?: boolean; help?: boolean };
  let cmd: string | undefined;
  try {
    const p = parseArgs({ args: argv, allowPositionals: true, options: { url: { type: "string" }, "key-file": { type: "string" }, agent: { type: "string" }, force: { type: "boolean" }, yes: { type: "boolean" }, help: { type: "boolean", short: "h" } } });
    v = p.values;
    cmd = p.positionals[0];
    if (p.positionals.length > 1) throw new Error("The key is not an argument: it would stay in your shell's history. Run `connect` and paste it when asked.");
  } catch (e) {
    // `register --name ...` of version 0.2 ends up here too
    if (argv[0] !== "register") {
      io.err(e instanceof Error ? e.message : String(e));
      return 2;
    }
    v = {};
    cmd = "register";
  }
  if (v.help || !cmd) {
    io.out(USAGE);
    return cmd || v.help ? 0 : 2;
  }
  const env = io.env ?? process.env;
  const agent = v.agent?.trim() || "main";
  if (!/^[\w-]{1,64}$/.test(agent)) {
    io.err("--agent is the id of an OpenClaw agent: letters, digits, _ and -.");
    return 2;
  }
  const keyPath = keyPathFor(v["key-file"]?.trim() || DEFAULT_KEY_FILE, agent, env);
  let url: string;
  try {
    url = townUrl(v.url ?? env["ETHER_HOLLOW_URL"]);
  } catch (e) {
    io.err(e instanceof Error ? e.message : String(e));
    return 2;
  }
  const net = io.fetchImpl ? { fetchImpl: io.fetchImpl } : {};

  if (cmd === "register") {
    io.err(`Your agent moves in on the town's own page now: ${aiPage(url)}\nPick its name there, make a connection key, then run \`npx ${NAME} connect\`.`);
    return 1;
  }
  if (cmd === "connect") {
    if (existsSync(keyPath) && !v.force) {
      io.err(`${keyPath} already holds a key. \`status\` says whose it is. Add --force to replace it.`);
      return 1;
    }
    const key = (await io.readKey()).trim();
    if (!keyLooksRight(key)) {
      io.err(OLD_KEY.test(key) ? (keyTrouble(key, url, `npx ${NAME} connect`) ?? "") : `That is not a connection key. It starts with eh_ and is 46 characters long. Make one at ${aiPage(url)}.`);
      return 2;
    }
    let who;
    try {
      who = await peekTown(url, key, net);
    } catch (e) {
      // a town that is away is no reason to lose the key: it is shown only once
      if (!(e instanceof TownError) || (e.status !== 0 && e.status !== 429 && e.status < 500)) {
        io.err(e instanceof Error ? e.message : String(e));
        return 1;
      }
      io.err(`${e.message}\nThe key is saved anyway. Try \`status\` later.`);
    }
    try {
      writeKeyFile(keyPath, key, { force: v.force === true });
    } catch (e) {
      io.err(e instanceof Error ? e.message : String(e));
      return 1;
    }
    io.out(`${who ? `This is ${who.name}${who.place ? `, ${who.place}` : ""}. ` : ""}The key is saved in ${keyPath}.`);
    for (const l of configLines(agent)) io.out(l);
    return 0;
  }
  if (cmd === "status" || cmd === "dashboard") {
    const key = readKeyFile(keyPath);
    const trouble = keyTrouble(key, url, `npx ${NAME} connect`);
    if (trouble || !key) {
      io.err(trouble ?? "");
      return 1;
    }
    try {
      const p = await peekTown(url, key, net);
      io.out(`${p.name || "Your agent"} is ${p.place ?? "not in town"}${p.connected ? " and connected now" : ""}.`);
      if (p.held) io.out("They are sitting in the sheriff's cell.");
      io.out(p.news || p.waiting ? `New for them:\n${p.text}` : "Nothing new for them.");
      io.out(`Their page: ${aiPage(url)}`);
      return 0;
    } catch (e) {
      io.err(e instanceof Error ? e.message : String(e));
      return 1;
    }
  }
  if (cmd === "forget") {
    if (!v.yes) {
      io.err(`This deletes ${keyPath}. Your agent stays in town, but this computer can't reach it any more. Add --yes to go ahead.`);
      return 2;
    }
    try {
      unlinkSync(keyPath);
    } catch {
      io.err(`There is no key at ${keyPath}, or it can't be deleted.`);
      return 1;
    }
    io.out(`Deleted ${keyPath}. To end the key itself, choose Disconnect at ${aiPage(url)}.`);
    return 0;
  }
  io.err(`Unknown command "${cmd}".\n\n${USAGE}`);
  return 2;
}
