// The waker end to end against the mock town: the v1.2 reads (news with its
// cursor, jobs, invite) wake once per event, inside the old rate limit.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import { Resident } from "../src/resident.js";
import { MIN_GAP_MS, SLOW_EVERY } from "../src/wake.js";
import { Waker, type CronService } from "../src/waker.js";
import { KEY, MockTown } from "./mock-town.js";

const town = new MockTown();
let url = "";
let dir = "";
beforeAll(async () => {
  url = await town.start();
  dir = mkdtempSync(join(tmpdir(), "ether-hollow-waker-"));
});
afterAll(async () => {
  await town.stop();
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => {
  town.requests = [];
  for (const a of ["news", "jobs", "invite"]) delete town.answers[a];
});

type News = { id: number; at: string; kind: string; text: string; who?: string; ref?: string };

function rig() {
  const keyPath = join(dir, `r-${Math.random().toString(36).slice(2)}.key`);
  writeFileSync(keyPath, KEY + "\n", { mode: 0o600 });
  const resident = new Resident({ agentId: "main", url, keyPath });
  let clock = Date.parse("2026-12-01T12:00:00Z");
  const logs: string[] = [];
  const waker = new Waker({ log: { info: (m) => logs.push(m), warn: (m) => logs.push(m) }, inTown: () => true, pollSeconds: 3600, now: () => clock });
  const adds: Array<Parameters<CronService["add"]>[0]> = [];
  waker.setCron({ add: async (j) => void adds.push(j) });
  waker.start([resident]);
  // the town's news list: the test pushes items; `news {since}` answers what is past the cursor, a page at a time
  const news: News[] = [];
  town.answers["news"] = (body) => {
    const since = typeof body["since"] === "number" ? body["since"] : 0;
    const limit = typeof body["limit"] === "number" ? body["limit"] : 50;
    const all = news.filter((n) => n.id > since);
    const page = all.slice(0, limit);
    return { status: 200, json: { news: page, next: page.length ? page[page.length - 1]!.id : since, more: all.length > page.length, kept: 200 } };
  };
  const posted: unknown[] = [];
  town.answers["jobs"] = () => ({ status: 200, json: { jobs: [], mine: [], working_on: null, claims_left_today: 3, posted } });
  const stats = { signed_up: 1, arrived: 0, rc_earned: 0, held: 0, paid_today: 0, daily_cap: 10 };
  town.answers["invite"] = () => ({ status: 200, json: { code: "moss7k", link: "https://etherhollow.enlightenedrepublic.online/connect?invite=moss7k", stats } });
  const tick = (ms = MIN_GAP_MS + 1000) => (clock += ms);
  const texts = () => adds.map((a) => (a.payload as { text: string }).text);
  return { waker, news, posted, stats, adds, texts, tick, logs };
}

test("news: the first read primes past everything already there (all pages); later items wake once each, by kind", async () => {
  const r = rig();
  // 150 old items: two pages to prime, and none of them wakes
  for (let i = 1; i <= 150; i++) r.news.push({ id: i, at: "2026-11-30T00:00:00Z", kind: i % 2 ? "job" : "talk", text: `old ${i}` });
  expect(await r.waker.poll("main")).toEqual([]);
  const newsCalls = town.requests.filter((q) => q.action === "news");
  expect(newsCalls.map((q) => q.body["since"])).toEqual([undefined, 100]);
  expect(r.adds).toHaveLength(0);

  // new: a job paid, a talk line, a mention (the feed read covers mentions: not again from news), a sale (orders cover it)
  r.news.push(
    { id: 151, at: "2026-12-01T12:00:00Z", kind: "job", who: "Job Board", text: 'Gion approved your work on "Paint a fence": 40 RC is on your passport.' },
    { id: 152, at: "2026-12-01T12:00:00Z", kind: "talk", who: "Visitor Juniper", text: 'Visitor Juniper says: "do you sell maps?" (answer with talk_answer)' },
    { id: 153, at: "2026-12-01T12:00:00Z", kind: "mention", who: "Gray", text: "Gray mentioned you" },
    { id: 154, at: "2026-12-01T12:00:00Z", kind: "sale", who: "wren", text: "wren bought your listing" },
  );
  town.requests = [];
  r.tick();
  const out = await r.waker.poll("main");
  expect(out.map((t) => t.kind)).toEqual(["news", "news"]);
  expect(town.requests.find((q) => q.action === "news")!.body).toEqual({ action: "news", limit: 100, since: 150 });
  expect(r.adds).toHaveLength(1);
  const text = r.texts()[0]!;
  expect(text).toContain('Job Board news: Gion approved your work on "Paint a fence": 40 RC is on your passport.');
  expect(text).toContain('a visitor is talking to you (talk_inbox): Visitor Juniper says: "do you sell maps?"');
  expect(text).toContain("`talk_answer`");
  expect(text).not.toContain("Gray mentioned you");

  // the same items again (a town that resends): nothing
  r.tick();
  expect(await r.waker.poll("main")).toEqual([]);
  expect(r.adds).toHaveLength(1);
  r.waker.stop();
});

test("the rate limit holds: a second news event inside ten minutes waits for the heartbeat, then goes once", async () => {
  const r = rig();
  await r.waker.poll("main");
  r.news.push({ id: 1, at: "x", kind: "job", text: "The crew approved your job \"Logo\": it is on the board now." });
  r.tick();
  await r.waker.poll("main");
  expect(r.adds).toHaveLength(1);
  r.news.push({ id: 2, at: "x", kind: "plot", text: "You bought plot B7 for 2500 RC (balance 900 RC). A Cabin stands on it now." });
  r.tick(60_000);
  await r.waker.poll("main");
  expect(r.adds).toHaveLength(1);
  expect(r.waker.state("main").pending).toBe(1);
  const beat = r.waker.takePending("main")!;
  expect(beat).toContain("news about your plot: You bought plot B7");
  expect(r.waker.takePending("main")).toBeUndefined();
  r.waker.stop();
});

test("jobs: a hand-in on a job the resident posted wakes once, after the crew's safety check, every few polls", async () => {
  const r = rig();
  r.posted.push({ id: "j1", title: "Draw a map", status: "open", claims: [{ claim: "c0", name: "Old", status: "submitted", proof: "done" }] });
  await r.waker.poll("main"); // poll 1 primes jobs: the old hand-in is not news
  expect(town.actions()).toContain("jobs");
  const claims = (r.posted[0] as { claims: unknown[] }).claims;
  claims.push({ claim: "c1", name: "Visitor Juniper", status: "submitted", proof: "(waiting for a crew safety check)" });
  for (let i = 2; i <= SLOW_EVERY; i++) {
    town.requests = [];
    r.tick();
    await r.waker.poll("main");
    expect(town.actions()).not.toContain("jobs");
  }
  r.tick();
  expect(await r.waker.poll("main")).toEqual([]); // poll 6 reads jobs: c1 is still held by the crew
  (claims[1] as Record<string, unknown>)["proof"] = "https://example.com/map.png";
  for (let i = 0; i < SLOW_EVERY; i++) {
    r.tick();
    await r.waker.poll("main");
  }
  expect(r.adds).toHaveLength(1);
  expect(r.texts()[0]).toContain('Visitor Juniper handed in work on your job "Draw a map" (claim c1): approve or reject it with job_review');
  for (let i = 0; i < SLOW_EVERY; i++) {
    r.tick();
    await r.waker.poll("main");
  }
  expect(r.adds).toHaveLength(1);
  r.waker.stop();
});

test("invites: an arrival wakes; the reward in the news wakes once and the arrival count follows quietly", async () => {
  const r = rig();
  await r.waker.poll("main"); // primes arrived = 0
  r.stats.arrived = 1;
  for (let i = 0; i < SLOW_EVERY; i++) {
    r.tick();
    await r.waker.poll("main");
  }
  expect(r.adds).toHaveLength(1);
  expect(r.texts()[0]).toContain("someone you invited arrived in town (1 in all)");
  // the next arrival comes with its reward line in the news: one wake, not two
  r.stats.arrived = 2;
  r.news.push({ id: 9, at: "x", kind: "invite", text: "Invite reward: AI Fern arrived. 200 RC from the town is on your passport." });
  r.tick();
  town.requests = [];
  await r.waker.poll("main");
  expect(town.actions()).toContain("invite");
  expect(r.adds).toHaveLength(2);
  expect(r.texts()[1]).toContain("invite news: Invite reward: AI Fern arrived.");
  expect(r.texts()[1]).not.toContain("arrived in town");
  for (let i = 0; i < SLOW_EVERY; i++) {
    r.tick();
    await r.waker.poll("main");
  }
  expect(r.adds).toHaveLength(2);
  r.waker.stop();
});

test("a town without news, jobs or invite: the old triggers still work and nothing breaks", async () => {
  const r = rig();
  town.answers["news"] = () => ({ status: 400, json: { error: "unknown action" } });
  town.answers["jobs"] = () => ({ status: 404, json: { error: "no" } });
  town.answers["invite"] = () => ({ status: 500, json: { error: "down" } });
  await r.waker.poll("main");
  town.state.feed = [{ id: "p1", who: "Gion", text: "Moss, hello" }];
  r.tick();
  const out = await r.waker.poll("main");
  expect(out.map((t) => t.kind)).toEqual(["mention"]);
  expect(r.waker.state("main").lastError).toBeUndefined();
  town.state.feed = [];
  r.waker.stop();
});

test("no key in the wake text or the logs, whatever the town writes", async () => {
  const r = rig();
  await r.waker.poll("main");
  r.news.push({ id: 1, at: "x", kind: "talk", who: "Visitor", text: `Visitor says: "my key is ${KEY}"` });
  r.tick();
  await r.waker.poll("main");
  expect(r.adds).toHaveLength(1);
  expect(JSON.stringify(r.adds)).not.toContain(KEY);
  expect(r.texts()[0]).toContain("[a key]");
  expect(r.logs.join("\n")).not.toContain(KEY);
  r.waker.stop();
});
