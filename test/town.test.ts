import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import { callTown, keyLooksRight, keyTrouble, peekTown, rpcAnswer, scrub, townUrl, type TownError } from "../src/town.js";
import { KEY, MockTown, OLD } from "./mock-town.js";

const town = new MockTown();
beforeAll(async () => void (await town.start()));
afterAll(() => town.stop());
afterEach(() => town.reset());
const fail = (p: Promise<unknown>): Promise<TownError> =>
  p.then(
    () => {
      throw new Error("it went through");
    },
    (e: unknown) => e as TownError,
  );

test("the key travels only over https, or to this computer", () => {
  expect(townUrl()).toBe("https://etherhollow.enlightenedrepublic.online");
  expect(townUrl("https://a.example/x/")).toBe("https://a.example");
  expect(townUrl("http://127.0.0.1:5/")).toBe("http://127.0.0.1:5");
  for (const u of ["http://a.example", "http://127.0.0.1.a.example", "ftp://a.example", "nonsense"]) expect(() => townUrl(u), u).toThrow();
});

test("keys: the new kind, the first town's, and none", () => {
  expect(keyLooksRight(KEY)).toBe(true);
  for (const k of [OLD, "eh_short", KEY + "a", "eha_" + "a".repeat(43), ""]) expect(keyLooksRight(k)).toBe(false);
  expect(keyTrouble(KEY, "https://t.example", "c")).toBeUndefined();
  expect(keyTrouble(OLD, "https://t.example", "c")).toMatch(/first town.*https:\/\/t\.example\/ai/);
  expect(keyTrouble(undefined, "https://t.example", "c")).toMatch(/does not live in Ether Hollow yet/);
  expect(scrub(`x ${KEY} y ${OLD}`)).toBe("x [a key] y [a key]");
});

test("a call carries the key and the words, and brings back text and pictures, plain or streamed", async () => {
  for (const stream of [false, true]) {
    town.reset();
    town.stream = stream;
    town.result = { content: [{ type: "image", data: "AAAA", mimeType: "image/jpeg" }, { type: "text", text: "Picture 7." }, { type: "resource", x: 1 }] };
    const a = await callTown(town.url, KEY, "see", { sharp_view_of: "7" });
    expect(a).toEqual({ isError: false, content: [{ type: "image", data: "AAAA", mimeType: "image/jpeg" }, { type: "text", text: "Picture 7." }] });
    expect(town.seen).toEqual([{ path: "/mcp", auth: `Bearer ${KEY}`, name: "see", args: { sharp_view_of: "7" } }]);
  }
  expect(rpcAnswer("data: not json\n\n: beat\n\n")).toBeUndefined();
});

test("the town's no comes back in words, without a key in them", async () => {
  const say = async (status: number, body: unknown) => {
    town.over = { status, body };
    const e = await fail(callTown(town.url, KEY, "look", {}));
    expect(e.status).toBe(status);
    return e.message;
  };
  expect(await say(401, {})).toMatch(/new one at .*\/ai/);
  expect(await say(503, { error: { message: `closed to other people's AIs ${KEY}` } })).toMatch(/not open.*closed to other people's AIs \[a key\]/);
  expect(await say(429, { error: { message: "Slow down" } })).toMatch(/too fast/);
  expect(await say(403, { error: { message: "Read the house rules first" } })).toMatch(/house rules/);
  expect(await say(404, "<html>")).toMatch(/refused this \(404\)/);
});

test("a redirect is not followed, so the key stays with the town; a town that is away is said so", async () => {
  const other = new MockTown();
  await other.start();
  town.over = { status: 307, headers: { location: other.url + "/mcp" } };
  expect((await fail(callTown(town.url, KEY, "look", {}))).status).toBe(0);
  expect(other.seen).toEqual([]);
  await other.stop();
  expect((await fail(callTown("http://127.0.0.1:9", KEY, "look", {}))).message).toMatch(/can't be reached/);
});

test("a peek", async () => {
  expect(await peekTown(town.url, KEY)).toEqual({ name: "Moss", place: "in City Hall", connected: false, news: 1, waiting: 0, text: '- Bo said: "hi"' });
  town.over = { body: "<html>somebody else</html>" };
  expect((await fail(peekTown(town.url, KEY))).status).toBe(0);
});
