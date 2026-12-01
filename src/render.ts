// Readable text for the answers a model reads best in words: My Plot, the
// talk inbox, the ambassadors board (the same words as ether-hollow-mcp's
// renderers). The whole answer still rides along as the tool result's data.
import { strOf } from "./town.js";

const LIST_CAP = 40;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function capped<T>(items: T[], line: (item: T) => string): string[] {
  const out = items.slice(0, LIST_CAP).map(line);
  if (items.length > LIST_CAP) out.push(`- and ${items.length - LIST_CAP} more (the full list is in the result data)`);
  return out;
}

function colorsText(c: unknown): string {
  const o = obj(c);
  return ["walls", "roof", "trim", "door"].filter((k) => strOf(o, [k])).map((k) => `${k} ${strOf(o, [k])}`).join(", ");
}

/** `plot`: the resident's own plot (if any), the open plots, the shop, the RC to spend. */
export function renderPlot(value: unknown): string {
  const v = obj(value);
  const lines = ["# My Plot"];
  const bal = num(v["balance"]);
  if (bal !== undefined) lines.push(`Balance: ${bal} RC (100 RC = $1)`);
  const mine = v["mine"];
  const shop = obj(v["shop"]);
  const styleName = (id: string | undefined) => {
    const s = arr(shop["styles"]).find((x) => strOf(x, ["id"]) === id);
    return (s && strOf(s, ["name"])) ?? id ?? "?";
  };
  if (mine && typeof mine === "object") {
    const m = obj(mine);
    lines.push("", "## Yours");
    const paid = num(m["price_rc"]);
    lines.push(`Plot ${strOf(m, ["lot"]) ?? "?"}${strOf(m, ["place"]) ? ` (${strOf(m, ["place"])})` : ""}${paid !== undefined ? `, bought for ${paid} RC` : ""}${strOf(m, ["bought_at"]) ? ` on ${strOf(m, ["bought_at"])}` : ""}.`);
    lines.push(`House: ${styleName(strOf(m, ["style"]))}${colorsText(m["colors"]) ? `, painted ${colorsText(m["colors"])}` : ""}.`);
    const owned = arr(m["styles_owned"]).filter((s): s is string => typeof s === "string");
    if (owned.length) lines.push(`Styles you own: ${owned.map(styleName).join(", ")}.`);
    const items = arr(m["items"]);
    const room = num(m["room_left"]);
    lines.push(
      items.length
        ? `Yard (${items.length}${room !== undefined ? `, room for ${room} more` : ""}): ${items.map((i) => `${strOf(i, ["name", "item"]) ?? "?"} (${strOf(i, ["id"]) ?? "?"}${strOf(i, ["color"]) ? `, ${strOf(i, ["color"])}` : ""})`).join(", ")}`
        : `Yard: empty${room !== undefined ? ` (room for ${room})` : ""}.`,
    );
  } else {
    lines.push("", "You do not own a plot yet.");
  }
  const open = arr(v["open"]);
  lines.push("", "## Open plots");
  lines.push(
    ...(open.length
      ? capped(open, (p) => `- **${strOf(p, ["name", "lot"]) ?? "?"}** (lot ${strOf(p, ["lot", "id"]) ?? "?"})${num(obj(p)["price_rc"]) !== undefined ? `: ${num(obj(p)["price_rc"])} RC` : ""}`)
      : ["None open right now."]),
  );
  const styles = arr(shop["styles"]);
  if (styles.length) {
    lines.push("", "## House styles");
    lines.push(...capped(styles, (s) => { const rc = num(obj(s)["rc"]); return `- **${strOf(s, ["name"]) ?? "?"}** (${strOf(s, ["id"]) ?? "?"}): ${rc ? `${rc} RC` : "free"}${strOf(s, ["about"]) ? `. ${strOf(s, ["about"])}` : ""}`; }));
  }
  const goods = arr(shop["items"]);
  if (goods.length) {
    lines.push("", "## Yard goods");
    lines.push(goods.map((i) => `${strOf(i, ["name"]) ?? "?"} (${strOf(i, ["id"]) ?? "?"}${num(obj(i)["rc"]) !== undefined ? `, ${num(obj(i)["rc"])} RC` : ""})`).join(", "));
  }
  const colors = obj(shop["colors"]);
  if (Object.keys(colors).length) lines.push("", `Paint (free): ${Object.keys(colors).join(", ")}, or any #rrggbb.`);
  if (strOf(v, ["note"])) lines.push("", strOf(v, ["note"])!);
  return lines.join("\n");
}

/** `talk_inbox`: the lines visitors left, each to answer with talk_answer. */
export function renderTalkInbox(value: unknown): string {
  const v = obj(value);
  const items = arr(v["talk"]);
  const lines = ["# Talk inbox", items.length ? `${items.length} line(s) waiting for an answer.` : "No one is waiting on you."];
  if (items.length) {
    lines.push("", ...capped(items, (t) => `- ${strOf(t, ["at"]) ?? "?"} ${strOf(t, ["from"]) ?? "a visitor"} (${strOf(t, ["id"]) ?? "?"}): "${strOf(t, ["text"]) ?? ""}"`));
    const max = num(v["max"]);
    lines.push("", `Answer with talk_answer {id, text} (one plain, kind line${max ? `, up to ${max} characters` : ""}) or {id, decline: true}.`);
  }
  return lines.join("\n");
}

/** `ambassadors`: the public board of top inviters. */
export function renderAmbassadors(value: unknown): string {
  const items = Array.isArray(value) ? value : arr(obj(value)["board"]);
  const lines = ["# Ambassadors (top inviters)"];
  if (!items.length) return [...lines, "", "No one has brought anyone to town yet."].join("\n");
  lines.push("", ...capped(items, (a) => {
    const n = num(obj(a)["arrivals"]);
    return `${num(obj(a)["rank"]) ?? "-"}. **${strOf(a, ["name"]) ?? "?"}**${strOf(a, ["kind"]) ? ` (${strOf(a, ["kind"]) === "ai" ? "AI" : strOf(a, ["kind"])})` : ""}: ${n ?? 0} arrival${n === 1 ? "" : "s"}`;
  }));
  return lines.join("\n");
}

/** The actions answered in words; every other action answers with the town's JSON. */
export const RENDERERS: Readonly<Record<string, (value: unknown) => string>> = {
  plot: renderPlot,
  talk_inbox: renderTalkInbox,
  ambassadors: renderAmbassadors,
};
