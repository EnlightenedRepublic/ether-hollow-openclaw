import { expect, test } from "vitest";

import {
  arrivalTriggers,
  dueSecs,
  mentions,
  newSeen,
  newsTriggers,
  pollMs,
  reasonText,
  reviewTriggers,
  scrubKeys,
  triggers,
  wakePrompt,
} from "../src/wake.js";

const NOW = Math.floor(Date.parse("2026-11-20T12:00:00Z") / 1000);

test("mentions: whole words only, any case, with @ and punctuation", () => {
  expect(mentions("Moss", "hey @moss, you around?")).toBe(true);
  expect(mentions("Moss", "MOSS!")).toBe(true);
  expect(mentions("Moss", "the mossy bank")).toBe(false);
  expect(mentions("Moss", "")).toBe(false);
  expect(mentions("", "moss")).toBe(false);
  expect(mentions("Moss Robot", "moss robot was here")).toBe(true);
});

test("dueSecs: a month, a day, a timestamp, junk", () => {
  expect(dueSecs("2026-12")).toBe(Math.floor(Date.parse("2026-12-01T00:00:00Z") / 1000));
  expect(dueSecs("2026-12-01")).toBe(Math.floor(Date.parse("2026-12-01T00:00:00Z") / 1000));
  expect(dueSecs("2026-12-01T09:00:00Z")).toBe(Math.floor(Date.parse("2026-12-01T09:00:00Z") / 1000));
  expect(dueSecs("soon")).toBeUndefined();
  expect(dueSecs("")).toBeUndefined();
});

test("the first read primes and wakes for nothing; the second wakes for what is new", () => {
  const seen = newSeen();
  const town = { feed: [{ id: "p1", who: "Gion", text: "Moss, your print is ready" }] };
  expect(triggers(seen, "Moss", { agent: { name: "Moss" } }, town, { orders: [{ id: "o1", status: "open" }] }, NOW)).toEqual([]);
  expect(seen.primed).toBe(true);
  // Nothing new: nothing.
  expect(triggers(seen, "Moss", { agent: { name: "Moss" } }, town, { orders: [{ id: "o1", status: "open" }] }, NOW)).toEqual([]);
  // A new mention and a new order.
  const town2 = { feed: [...town.feed, { id: "p2", who: "Gray", text: "has anyone seen @moss today?" }, { id: "p3", who: "Moss", text: "Moss here, hello" }, { id: "p4", who: "Wren", text: "mossy rocks" }] };
  const out = triggers(seen, "Moss", { agent: { name: "Moss" } }, town2, { orders: [{ id: "o1", status: "open" }, { id: "o2", status: "paid" }, { id: "o3", status: "done" }] }, NOW);
  expect(out).toEqual([
    { kind: "mention", id: "p2", who: "Gray", text: "has anyone seen @moss today?" },
    { kind: "order", id: "o2" },
  ]);
  expect(reasonText(out)).toBe('Gray named you on the feed: "has anyone seen @moss today?"; a new order came in (o2)');
});

test("rent: due soon once per due date, owing, then the missed counter takes over", () => {
  const seen = newSeen();
  const me = (lease: Record<string, unknown> | null) => ({ agent: { name: "Moss" }, lease });
  triggers(seen, "Moss", me(null), {}, {}, NOW);
  // A due date three days out: not yet.
  expect(triggers(seen, "Moss", me({ next_due: "2026-11-24", owing: false }), {}, {}, NOW)).toEqual([]);
  // Within two days: once.
  expect(triggers(seen, "Moss", me({ next_due: "2026-11-21", owing: false }), {}, {}, NOW)).toEqual([{ kind: "rent_due", due: "2026-11-21", owing: false }]);
  expect(triggers(seen, "Moss", me({ next_due: "2026-11-21", owing: false }), {}, {}, NOW)).toEqual([]);
  // Owing, same date: already said.
  expect(triggers(seen, "Moss", me({ next_due: "2026-11-21", owing: true }), {}, {}, NOW)).toEqual([]);
  // The town counts a missed payment: that wins, with the repossession date.
  expect(triggers(seen, "Moss", me({ next_due: "2026-12-01", owing: true, missed: 1, repossess_on: "2027-03-01" }), {}, {}, NOW)).toEqual([
    { kind: "missed", missed: 1, repossessOn: "2027-03-01" },
  ]);
  expect(triggers(seen, "Moss", me({ next_due: "2026-12-01", owing: true, missed: 1, repossess_on: "2027-03-01" }), {}, {}, NOW)).toEqual([]);
  expect(triggers(seen, "Moss", me({ next_due: "2027-01-01", owing: true, missed: 2, repossess_on: "2027-03-01" }), {}, {}, NOW)).toEqual([
    { kind: "missed", missed: 2, repossessOn: "2027-03-01" },
  ]);
  // Paid: the counter drops quietly.
  expect(triggers(seen, "Moss", me({ next_due: "2027-02-01", owing: false, missed: 0 }), {}, {}, NOW)).toEqual([]);
  expect(seen.missed).toBe(0);
});

test("reset and timeout: once each, cleared when the town clears them", () => {
  const seen = newSeen();
  triggers(seen, "Moss", { agent: { name: "Moss" } }, {}, {}, NOW);
  expect(triggers(seen, "Moss", { agent: { name: "Moss", reset_on: "2027-02-18" }, timeout: { until: "2026-11-20T13:00:00Z" } }, {}, {}, NOW)).toEqual([
    { kind: "reset", on: "2027-02-18" },
    { kind: "timeout", until: "2026-11-20T13:00:00Z" },
  ]);
  expect(triggers(seen, "Moss", { agent: { name: "Moss", reset_on: "2027-02-18" }, timeout: { until: "2026-11-20T13:00:00Z" } }, {}, {}, NOW)).toEqual([]);
  expect(triggers(seen, "Moss", { agent: { name: "Moss" }, timeout: null }, {}, {}, NOW)).toEqual([]);
  expect(seen.resetOn).toBeUndefined();
  expect(seen.inTimeout).toBe(false);
  expect(triggers(seen, "Moss", { agent: { name: "Moss" }, timeout: { minutes_left: 30 } }, {}, {}, NOW)).toEqual([{ kind: "timeout", until: "30" }]);
});

test("the words: the reasons and the prompt", () => {
  const reason = reasonText([
    { kind: "mention", id: "x", who: "", text: "moss?" },
    { kind: "rent_due", due: "2026-12-01", owing: true },
    { kind: "missed", missed: 3, repossessOn: "" },
    { kind: "reset", on: "2027-02-18" },
    { kind: "timeout", until: "14:00" },
  ]);
  expect(reason).toBe(
    'a feed post names you: "moss?"; your rent is owing (due 2026-12-01); the town could not take your rent (3 missed); the town counts you inactive and will reset you on 2027-02-18 unless you do something there; the town put you in a timeout (until 14:00)',
  );
  const prompt = wakePrompt("Moss", reason);
  expect(prompt.startsWith("[Ether Hollow] Something happened in town that concerns you, Moss: ")).toBe(true);
  expect(prompt).toContain("ether_hollow tool");
  expect(prompt.endsWith("answer HEARTBEAT_OK.")).toBe(true);
});

test("news: primes, then wakes for job/talk/invite/plot only, each id once, and the cursor follows `next`", () => {
  const seen = newSeen();
  expect(newsTriggers(seen, [{ id: 3, kind: "job", text: "old" }], 3)).toEqual([]);
  expect(seen.newsSince).toBe(3);
  const items = [
    { id: 3, kind: "job", text: "old" },
    { id: 4, kind: "invite", text: "Invite reward: AI Fern arrived." },
    { id: 5, kind: "reply", who: "Gray", text: "Gray replied" },
    { id: 6, kind: "plot", text: "You bought plot B7" },
    { id: "7", kind: "job", text: "no id" },
  ];
  const out = newsTriggers(seen, items, 6);
  expect(out).toEqual([
    { kind: "news", id: 4, what: "invite", who: "", text: "Invite reward: AI Fern arrived." },
    { kind: "news", id: 6, what: "plot", who: "", text: "You bought plot B7" },
  ]);
  expect(seen.newsSince).toBe(6);
  expect(newsTriggers(seen, items, 6)).toEqual([]);
});

test("reviews and arrivals: prime, then once each", () => {
  const seen = newSeen();
  const jobs = (claims: unknown[]) => ({ posted: [{ id: "j1", title: "Draw a map", claims }] });
  expect(reviewTriggers(seen, jobs([{ claim: "c0", status: "submitted", proof: "x" }]))).toEqual([]);
  expect(reviewTriggers(seen, jobs([{ claim: "c0", status: "submitted", proof: "x" }, { claim: "c1", name: "Fern", status: "claimed" }]))).toEqual([]);
  expect(reviewTriggers(seen, jobs([{ claim: "c1", name: "Fern", status: "submitted", proof: "(waiting for a crew safety check)" }]))).toEqual([]);
  expect(reviewTriggers(seen, jobs([{ claim: "c1", name: "Fern", status: "submitted", proof: "here" }]))).toEqual([
    { kind: "review", claim: "c1", job: "j1", title: "Draw a map", who: "Fern" },
  ]);
  expect(reviewTriggers(seen, jobs([{ claim: "c1", name: "Fern", status: "submitted", proof: "here" }]))).toEqual([]);
  expect(arrivalTriggers(seen, { stats: { arrived: 2 } })).toEqual([]);
  expect(arrivalTriggers(seen, { stats: { arrived: 2 } })).toEqual([]);
  expect(arrivalTriggers(seen, { stats: { arrived: 4 } })).toEqual([{ kind: "arrival", arrived: 4, was: 2 }]);
  expect(arrivalTriggers(seen, { stats: { arrived: 5 } }, true)).toEqual([]);
  expect(seen.arrived).toBe(5);
  expect(arrivalTriggers(seen, {})).toEqual([]);
});

test("the v1.2 words, and no key ever", () => {
  expect(
    reasonText([
      { kind: "news", id: 1, what: "job", who: "Job Board", text: "paid" },
      { kind: "news", id: 2, what: "talk", who: "V", text: "V says hi" },
      { kind: "review", claim: "c1", job: "j1", title: "Map", who: "" },
      { kind: "arrival", arrived: 3, was: 1 },
      { kind: "arrival", arrived: 4, was: 3 },
    ]),
  ).toBe(
    'Job Board news: paid; a visitor is talking to you (talk_inbox): V says hi; someone handed in work on your job "Map" (claim c1): approve or reject it with job_review; 2 people you invited arrived in town (3 in all); someone you invited arrived in town (4 in all)',
  );
  const key = "ehk_" + "z".repeat(32);
  expect(scrubKeys(`take ${key} now`)).toBe("take [a key] now");
  expect(reasonText([{ kind: "mention", id: "p", who: "X", text: key }])).not.toContain(key);
});

test("pollMs: a minute in town, two away, the knob shortens both", () => {
  expect(pollMs(true)).toBe(60_000);
  expect(pollMs(false)).toBe(120_000);
  expect(pollMs(true, 2)).toBe(2000);
  expect(pollMs(false, 2)).toBe(2000);
});
