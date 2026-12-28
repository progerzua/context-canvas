// Finding lines, chips and tags of a mounted block (core/frontend/line-locator.ts). Bundled from source (it is
// browser code, not in the compiled pure tree) and run on a stand-in DOM that knows the few selectors it uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const bundled = buildSync({
  absWorkingDir: join(dirname(fileURLToPath(import.meta.url)), "..", ".."),
  entryPoints: ["core/frontend/line-locator.ts"], bundle: true, format: "esm", platform: "neutral", write: false,
});
const L = await import("data:text/javascript;base64," + Buffer.from(bundled.outputFiles[0].text).toString("base64"));

/** A node with classes, data-* attributes and children; querySelector(All) for ".c", "[data-x]", "[data-x=\"v\"]", ".c[data-x=\"v\"]". */
class El {
  constructor(cls = "", data = {}, children = []) {
    this.classList = new Set(cls.split(/\s+/).filter(Boolean));
    this.dataset = { ...data };
    this.children = children;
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
const chip = ref => new El("ref", { ref });

test("refKey and sameRef: data-ref texts name addresses, however they are written", () => {
  assert.equal(L.refKey("C1:5-5"), "C1:5");
  assert.equal(L.refKey("C1:04"), "C1:4");
  assert.equal(L.refKey(" C2:2"), "C2:2");
  assert.equal(L.refKey("ns/C1"), "ns/C1");
  assert.equal(L.refKey("nope"), null);
  assert.equal(L.refKey(undefined), null);
  assert.equal(L.sameRef("C1:5-5", "C1:5"), true);
  assert.equal(L.sameRef(" C2:2", "C2:2"), true);
  assert.equal(L.sameRef("C1:5", "C1:5-6"), false);
  assert.equal(L.sameRef("C1", "C1:1"), false);
  assert.equal(L.sameRef("nope", "nope"), false);
});

test("refChips: every chip of a block naming the address, so each written link gets its own mark", () => {
  const a = chip("C3:10"), b = chip("C3:10-10"), c = chip("C3:11"), d = chip("C3:10");
  const q1 = new El("block", {}, [new El("", {}, [a, c]), b, d]);
  assert.deepEqual(L.refChips(q1, "C3:10"), [a, b, d]);
  assert.deepEqual(L.refChips(q1, "C3:11"), [c]);
  assert.deepEqual(L.refChips(q1, "C9"), []);
});

const ln = (n, kids = []) => new El("ln", { line: String(n) }, kids);
const tag = (t, ref) => new El("tag", { t, ref });

test("lineEl, lineRows and linesIn: the rows of a block by their data-line", () => {
  const rows = [ln(9), ln(10, [tag("Q1", "C3:10")]), ln(11), ln(12)];
  const c3 = new El("block", {}, [new El("seglabel"), ...rows]);
  assert.equal(L.lineEl(c3, 11), rows[2]);
  assert.equal(L.lineEl(c3, 13), null);
  assert.equal(L.lineEl(undefined, 1), null);
  assert.deepEqual(L.lineRows(c3).map(r => r.line), ["9", "10", "11", "12"]);
  assert.equal(L.lineRows(c3)[0].row, rows[0]);
  assert.deepEqual(L.linesIn(c3, 10, 11), [rows[1], rows[2]]);
  assert.deepEqual(L.linesIn(c3, 12, 12), [rows[3]]);
  assert.deepEqual(L.linesIn(c3, 20, 30), []);
});

test("refAnchor finds an arrow's own chip by its text as written; tagsFor matches line tags by address", () => {
  const a = new El("", { ref: "C1:04" }), b = chip("C1:5-5"), c = chip(" C2:2"), d = chip("C1:5"), e = chip("C1:5");
  const q1 = new El("block", {}, [a, b, c, d, e]);
  assert.equal(L.refAnchor(q1, "C1:04"), a);
  assert.equal(L.refAnchor(q1, " C2:2"), c);
  // two writings of one address are two anchors; the same text twice shares the first (as before the fix)
  assert.equal(L.refAnchor(q1, "C1:5-5"), b);
  assert.equal(L.refAnchor(q1, "C1:5"), d);
  assert.equal(L.refAnchor(q1, "C1:4"), null, "no chip is written C1:4");
  assert.equal(L.refAnchor(undefined, "C1:04"), null);
  const t1 = tag("Q1", "C1:5"), t2 = tag("Q1", "C1:5-5"), t3 = tag("Q2", "C1:5"), t4 = tag("Q1", "C1:6");
  const c1 = new El("block", {}, [ln(5, [t1, t2, t3]), ln(6, [t4])]);
  assert.deepEqual(L.tagsFor(c1, "Q1", "C1:5"), [t1, t2]);
  assert.deepEqual(L.tagsFor(c1, "Q2", "C1:5-5"), [t3]);
  assert.deepEqual(L.tagsFor(c1, "Q3", "C1:5"), []);
});
