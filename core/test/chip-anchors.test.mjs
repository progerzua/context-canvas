// Arrows start from their own chip: two writings of one address in different paragraphs ([[C1:2-2]] and [[C1:2]])
// are two chips at two heights, and each arrow starts from, and its way back lands on, its own one. The scenario of
// the review of the address fix: build the page, measure a stand-in DOM, draw the wires.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReview } from "../lib/build.mjs";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const bundled = buildSync({
  absWorkingDir: ROOT, bundle: true, format: "esm", platform: "neutral", write: false,
  stdin: {
    resolveDir: join(ROOT, "core/frontend"),
    contents: 'export { targetsOf } from "./pure/targets.ts"; export { createMeasurer } from "./measure.ts"; ' +
      'export { buildWiresSvg, endOf } from "./pure/wires.ts"; export { refAnchor } from "./line-locator.ts"; ' +
      'export { tagMarkup, targetAt } from "./pure/targets.ts";',
  },
});
const api = await import("data:text/javascript;base64," + Buffer.from(bundled.outputFiles[0].text).toString("base64"));

class El {
  constructor(cls = "", data = {}, children = [], box = {}) {
    this.classList = new Set(cls.split(/\s+/).filter(Boolean));
    this.dataset = { ...data };
    this.children = children;
    Object.assign(this, { offsetTop: 0, offsetHeight: 0, offsetWidth: 0, offsetParent: null }, box);
    for (const c of children) if (c.offsetParent === null) c.offsetParent = this;
  }
  *all() { for (const c of this.children) { yield c; yield* c.all(); } }
  matches(sel) {
    const m = sel.match(/^(?:\.([\w-]+))?(?:\[data-([\w-]+)(?:="([^"]*)")?\])?$/);
    if (!m) throw new Error(`stand-in DOM does not know ${sel}`);
    const [, cls, attr, value] = m;
    if (cls && !this.classList.has(cls)) return false;
    if (attr) { const v = this.dataset[attr]; if (v === undefined || (value !== undefined && v !== value)) return false; }
    return true;
  }
  querySelectorAll(sel) { return [...this.all()].filter(e => e.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

/** E1 with one paragraph per written ref (chips 100 px apart), C1 with line 2: the comment-end heights of the wires. */
function wires(writings) {
  const r = buildReview({
    format: "canvas-review/1", id: "duo",
    blocks: [{ id: "C1", kind: "text", content: "a\nb\nc" },
      { id: "E1", kind: "explain", title: "T", html: writings.map((w, i) => `<p>[[${w}|check ${i}]]</p>`).join("") }],
  }, { baseDir: ROOT });
  assert.deepEqual(r.errors, []);
  const refs = [...r.data.blocks[1].html.matchAll(/data-ref="([^"]+)"/g)].map(m => m[1]);
  const chips = refs.map((ref, i) => new El("ref", { ref }, [], { offsetTop: 30 + 100 * i, offsetHeight: 20 }));
  const els = {
    E1: new El("block", {}, chips, { offsetHeight: 300, offsetWidth: 300 }),
    C1: new El("block", {}, [new El("ln", { line: "2" }, [], { offsetTop: 50, offsetHeight: 20 })], { offsetHeight: 200, offsetWidth: 300 }),
  };
  const targets = api.targetsOf(r.data);
  const m = api.createMeasurer(els).measureAll(Object.keys(els), targets);
  const svg = api.buildWiresSvg(targets, () => true, { E1: { x: 0, y: 0 }, C1: { x: 600, y: 0 } }, m, null);
  const ys = [...svg.matchAll(/data-side="comment" cx="\d+" cy="(\d+)"/g)].map(x => +x[1]);
  // The way back from each arrow (arrow end "comment" → its chip), as arrows.ts flashes it.
  const back = targets.map(t => chips.indexOf(api.refAnchor(els.E1, api.endOf(t, "comment").ref)));
  // The tags on line 2 of C1, as render-dom writes them, and the way back from each: tag → its arrow → its chip.
  const tags = targets.filter(t => !t.whole && t.a === 2).map(api.tagMarkup).map(h => ({ t: h.match(/data-t="([^"]*)"/)[1], ref: h.match(/data-ref="([^"]*)"/)[1] }));
  const fromTags = tags.map(g => { const t = api.targetAt(targets, g.t, g.ref); return [targets.indexOf(t), chips.indexOf(api.refAnchor(els.E1, api.endOf(t, "comment").ref))]; });
  return { refs, ys, back, fromTags, keys: targets.map(t => t.key) };
}

test("two writings of one address in different paragraphs: each arrow starts from and returns to its own chip", () => {
  for (const pair of [["C1:2-2", "C1:2"], ["C1:02", "C1:2"]]) {
    const w = wires(pair);
    assert.deepEqual(w.refs, pair);
    assert.deepEqual(w.keys, ["C1:2", "C1:2"], "one address");
    assert.deepEqual(w.ys, [40, 140], `${pair.join(" / ")}: two heights, as at 3ff88c7`);
    assert.deepEqual(w.back, [0, 1], `${pair.join(" / ")}: the way back lands on the arrow's own chip`);
    assert.deepEqual(w.fromTags, [[0, 0], [1, 1]], `${pair.join(" / ")}: each tag on the target line opens its own arrow and chip`);
  }
});

test("the same text twice shares the first chip, as it always did", () => {
  const w = wires(["C1:2", "C1:2"]);
  assert.deepEqual(w.ys, [40, 40]);
  assert.deepEqual(w.back, [0, 0]);
  assert.deepEqual(w.fromTags, [[0, 0], [0, 0]]);
});
