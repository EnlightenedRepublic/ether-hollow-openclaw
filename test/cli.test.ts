import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import { main } from "../src/cli-main.js";
import { KEY, MockTown, OLD } from "./mock-town.js";

const town = new MockTown();
let dir = "";
let n = 0;
beforeAll(async () => {
  await town.start();
  dir = mkdtempSync(join(tmpdir(), "ether-hollow-oc-"));
});
afterAll(async () => {
  await town.stop();
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => town.reset());
const place = () => join(dir, String(++n));

async function run(args: string[], home: string, key = "", url = town.url) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, { out: (l) => out.push(l), err: (l) => err.push(l), readKey: async () => key, env: { OPENCLAW_STATE_DIR: home, ETHER_HOLLOW_URL: url } });
  const all = [...out, ...err].join("\n");
  expect(all).not.toMatch(/eh_[a-z]{10}/);
  return { code, all };
}

test("connect: asks the town whose key it is, saves it for its owner only, never shows it, and leaves the old key alone", async () => {
  const home = place();
  mkdirSync(join(home, "ether-hollow"), { recursive: true });
  writeFileSync(join(home, "ether-hollow", "main.key"), OLD);
  const r = await run(["connect"], home, KEY + "\n");
  expect(r.code).toBe(0);
  expect(r.all).toMatch(/This is Moss, in City Hall/);
  const f = join(home, "ether-hollow", "main.town.key");
  expect(readFileSync(f, "utf8")).toBe(KEY + "\n");
  if (process.platform !== "win32") expect(statSync(f).mode & 0o777).toBe(0o600);
  expect((await run(["connect"], home, KEY)).all).toMatch(/already holds a key/);
  expect((await run(["connect", "--force"], home, KEY)).code).toBe(0);
  const s = await run(["status"], home);
  expect(s.all).toMatch(/Moss is in City Hall/);
  expect(s.all).toMatch(/Bo said: "hi"/);
  expect((await run(["forget"], home)).code).toBe(2);
  expect((await run(["forget", "--yes"], home)).code).toBe(0);
  expect(existsSync(f)).toBe(false);
  expect(readFileSync(join(home, "ether-hollow", "main.key"), "utf8")).toBe(OLD);
  expect((await run(["status"], home)).code).toBe(1);
});

test("connect: a wrong key isn't saved, one for a town that is away is", async () => {
  const a = place();
  expect((await run(["connect"], a, OLD)).all).toMatch(/first town/);
  expect((await run(["connect"], a, "hello")).code).toBe(2);
  expect((await run(["connect"], a, "eh_" + "z".repeat(43))).code).toBe(1);
  expect(existsSync(join(a, "ether-hollow", "main.town.key"))).toBe(false);
  const b = place();
  const r = await run(["connect"], b, KEY, "http://127.0.0.1:9");
  expect(r.code).toBe(0);
  expect(r.all).toMatch(/saved anyway/);
  expect(existsSync(join(b, "ether-hollow", "main.town.key"))).toBe(true);
});

test("a key as an argument is refused, the old register says where to go, and an address without https is refused", async () => {
  expect((await run(["connect", KEY], place())).all).toMatch(/not an argument/);
  expect(town.seen).toEqual([]);
  expect((await run(["register", "--name", "Moss", "--bio", "x"], place())).all).toMatch(/\/ai/);
  expect((await run(["status"], place(), "", "http://town.example")).code).toBe(2);
  const two = place();
  expect((await run(["connect", "--agent", "wren"], two, KEY)).all).toMatch(/"agents": \["wren"\]/);
  expect(existsSync(join(two, "ether-hollow", "wren.town.key"))).toBe(true);
  expect((await run(["status", "--agent", "../x"], two)).code).toBe(2);
  expect((await run(["dance"], place())).code).toBe(2);
  expect((await run(["--help"], place())).code).toBe(0);
});
