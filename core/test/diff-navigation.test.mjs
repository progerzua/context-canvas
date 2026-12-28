// Side-aware Diff navigation tests: (gid, side, n) -> rowId index, base/head isolation in geometry,
// range highlighting skipping foreign insertions, Tour 4-tuple focus, and A11/A12 chip/tag identity on Diff.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const expectedFixture = JSON.parse(readFileSync(join(ROOT, "core/test/fixtures/diff-pair/expected-models.json"), "utf8"));

const bundle = buildSync({
  absWorkingDir: ROOT, bundle: true, format: "esm", platform: "neutral", write: false,
  stdin: {
    resolveDir: join(ROOT, "core/frontend"),
    contents: `
      export { buildRowIndex, lineEl, linesIn, refAnchor, refChips, tagsFor, refKey, sameRef } from "./line-locator.ts";
      export { createMeasurer } from "./measure.ts";
      export { targetsOf, tagMarkup, targetAt } from "./pure/targets.ts";
      export { buildWiresSvg, endOf, endLabel, endBounds } from "./pure/wires.ts";
      export { stepItems, itemRect } from "./pure/tour.ts";
      export { createArrowMenu } from "./arrows.ts";
    `,
  },
});
const api = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"));

class El {
  constructor(tag = "div", cls = "", data = {}, children = [], box = {}) {
    this.tagName = tag.toUpperCase();
    this._cls = new Set(cls.split(/\s+/).filter(Boolean));
    this.dataset = { ...data };
    this.children = [];
    this.parent = null;
    this.id = "";
    this.innerHTML = "";
    this.style = { _p: {}, setProperty(k, v) { this._p[k] = v; }, removeProperty(k) { delete this._p[k]; } };
    this.classList = {
      add: (...xs) => xs.forEach(x => this._cls.add(x)),
      remove: (...xs) => xs.forEach(x => this._cls.delete(x)),
      contains: x => this._cls.has(x),
      toggle: (x, f) => { const on = f === undefined ? !this._cls.has(x) : !!f; on ? this._cls.add(x) : this._cls.delete(x); return on; },
    };
    Object.assign(this, { offsetTop: 0, offsetHeight: 20, offsetWidth: 300, offsetParent: null }, box);
    for (const c of children) this.append(c);
  }
  append(c) { c.parent = this; if (c.offsetParent === null) c.offsetParent = this; this.children.push(c); return c; }
  contains(el) { let cur = el; while (cur) { if (cur === this) return true; cur = cur.parent; } return false; }
  matches(sel) {
    if (sel === "button") return this.tagName === "BUTTON";
    const m = sel.match(/^(?:\.([\w-]+))?(?:\[data-([\w-]+)(?:="([^"]*)")?\])?$/);
    if (!m) return false;
    const [, cls, attr, val] = m;
    if (cls && !this._cls.has(cls)) return false;
    if (attr) { const v = this.dataset[attr]; if (v === undefined || (val !== undefined && v !== val)) return false; }
    return true;
  }
  closest(sel) { let cur = this; while (cur) { if (cur.matches(sel)) return cur; cur = cur.parent; } return null; }
  *all() { for (const c of this.children) { yield c; yield* c.all(); } }
  querySelectorAll(sel) { return [...this.all()].filter(e => e.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 400, height: 300 }; }
  addEventListener() {}
  focus() {}
}

test("buildRowIndex, lineEl, and linesIn isolate base vs head and skip foreign insertions on range", () => {
  const d1Data = { id: "D1", kind: "diff", provenance: null, lang: "py", ...expectedFixture.models.D1 };
  const rowIndex = api.buildRowIndex([d1Data]);
  const rows = d1Data.hunks[0].rows.map((r, i) =>
    new El("div", "ln diff-ln", { row: r.rowId }, [], { offsetTop: 40 + i * 20, offsetHeight: 20 }),
  );
  const d1El = new El("div", "block diff", { block: "D1" }, rows, { offsetHeight: 300, offsetWidth: 400 });

  // Context row b122.h124 is addressed by both base:122 and head:124.
  const ctxByBase = api.lineEl(d1El, 122, "base", rowIndex, "D1");
  const ctxByHead = api.lineEl(d1El, 124, "head", rowIndex, "D1");
  assert.equal(ctxByBase?.dataset.row, "b122.h124");
  assert.equal(ctxByBase, ctxByHead);

  // Replacement rows base:121 and head:121 are two separate DOM rows.
  const b121 = api.lineEl(d1El, 121, "base", rowIndex, "D1");
  const h121 = api.lineEl(d1El, 121, "head", rowIndex, "D1");
  assert.equal(b121?.dataset.row, "b121");
  assert.equal(h121?.dataset.row, "h121");
  assert.notEqual(b121, h121);

  // Range base:120-122 skips foreign head insertions h121, h122, h123!
  const baseRange = api.linesIn(d1El, 120, 122, "base", rowIndex, "D1").map(e => e.dataset.row);
  assert.deepEqual(baseRange, ["b120.h120", "b121", "b122.h124"]);

  // Range head:121-123 skips deleted base row b121!
  const headRange = api.linesIn(d1El, 121, 123, "head", rowIndex, "D1").map(e => e.dataset.row);
  assert.deepEqual(headRange, ["h121", "h122", "h123"]);
});

test("A11/A12 + side isolation on Diff: two writings of base:121 and one head:121 keep distinct chips, wires, tags, and return paths", () => {
  globalThis.Element = El;
  globalThis.Node = El;
  globalThis.document = { addEventListener() {} };

  const d1Data = { id: "D1", kind: "diff", provenance: null, lang: "py", ...expectedFixture.models.D1 };
  const q1Data = {
    id: "Q1", kind: "comment", author: "reviewer", label: "Check",
    html: '<p><span class="ref" data-ref="D1:base:121-121">b1</span></p>' +
          '<p><span class="ref" data-ref="D1:base:121">b2</span></p>' +
          '<p><span class="ref" data-ref="D1:head:121">h1</span></p>',
  };
  const links = [
    { from: "Q1", to: "D1", side: "base", a: 121, b: 121, label: "b1", origin: "inline" },
    { from: "Q1", to: "D1", side: "base", a: 121, b: 121, label: "b2", origin: "inline" },
    { from: "Q1", to: "D1", side: "head", a: 121, b: 121, label: "h1", origin: "inline" },
  ];
  const targets = api.targetsOf({ blocks: [d1Data, q1Data], links });
  assert.deepEqual(targets.map(t => ({ ref: t.ref, key: t.key, side: t.side, a: t.a })), [
    { ref: "D1:base:121-121", key: "D1:base:121", side: "base", a: 121 },
    { ref: "D1:base:121", key: "D1:base:121", side: "base", a: 121 },
    { ref: "D1:head:121", key: "D1:head:121", side: "head", a: 121 },
  ]);

  // Build stand-in DOM with 3 chips at Y=30, 130, 230 (centres 40, 140, 240) and diff rows at 40+i*20.
  const root = new El("div", "root");
  const chip0 = new El("span", "ref", { ref: "D1:base:121-121" }, [], { offsetTop: 30, offsetHeight: 20 });
  const chip1 = new El("span", "ref", { ref: "D1:base:121" }, [], { offsetTop: 130, offsetHeight: 20 });
  const chip2 = new El("span", "ref", { ref: "D1:head:121" }, [], { offsetTop: 230, offsetHeight: 20 });
  const q1El = root.append(new El("div", "block", { block: "Q1" }, [chip0, chip1, chip2], { offsetHeight: 300, offsetWidth: 300 }));
  q1El.id = "b-Q1";

  const tag0 = new El("span", "tag", { t: "Q1", ref: targets[0].ref });
  const tag1 = new El("span", "tag", { t: "Q1", ref: targets[1].ref });
  const tag2 = new El("span", "tag", { t: "Q1", ref: targets[2].ref });
  const diffRows = d1Data.hunks[0].rows.map((r, i) => {
    const rowTags = r.rowId === "b121" ? [tag0, tag1] : r.rowId === "h121" ? [tag2] : [];
    return new El("div", "ln diff-ln", { row: r.rowId }, rowTags, { offsetTop: 40 + i * 20, offsetHeight: 20 });
  });
  const d1El = root.append(new El("div", "block diff", { block: "D1" }, diffRows, { offsetHeight: 300, offsetWidth: 400 }));
  d1El.id = "b-D1";

  const rowIndex = api.buildRowIndex([d1Data, q1Data]);
  const els = { Q1: q1El, D1: d1El };
  const pos = { Q1: { x: 0, y: 0 }, D1: { x: 500, y: 0 } };
  const meas = api.createMeasurer(els, rowIndex);
  const metrics = meas.measureAll(["Q1", "D1"], targets);
  const svg = api.buildWiresSvg(targets, () => true, pos, metrics, null);

  // Comment ends start at 3 distinct heights: 40, 140, 240!
  const commentYs = [...svg.matchAll(/data-side="comment" cx="\d+" cy="(\d+)"/g)].map(m => +m[1]);
  assert.deepEqual(commentYs, [40, 140, 240]);

  // Code ends land at b121 (idx 3 -> top 100, mid 110) for base:121, and h121 (idx 4 -> top 120, mid 130) for head:121!
  const codeYs = [...svg.matchAll(/data-side="code" cx="\d+" cy="(\d+)"/g)].map(m => +m[1]);
  assert.deepEqual(codeYs, [110, 110, 130]);

  // Side-aware refChips & tagsFor never bleed base into head!
  assert.deepEqual(api.refChips(q1El, "D1:base:121"), [chip0, chip1]);
  assert.deepEqual(api.refChips(q1El, "D1:head:121"), [chip2]);
  assert.deepEqual(api.tagsFor(d1El, "Q1", "D1:base:121"), [tag0, tag1]);
  assert.deepEqual(api.tagsFor(d1El, "Q1", "D1:head:121"), [tag2]);

  // Clicking each tag (A12) opens its own arrow and flashes its own chip!
  const menu = root.append(new El("div", "arrowmenu"));
  const wires = root.append(new El("svg", "wires"));
  let lastGoTo = null;
  const ctrl = api.createArrowMenu({
    root, menu, wires, targets,
    byId: { Q1: q1Data, D1: d1Data },
    els, pos,
    width: meas.width, height: meas.height, lineBox: meas.lineBox, rowIndex,
    toWorld: (x, y) => ({ x, y }),
    viewFor: () => ({ x: 0, y: 0, k: 1 }),
    currentView: () => ({ x: 0, y: 0, k: 1 }),
    otherPane: () => null,
    onGoTo: end => { lastGoTo = end; },
  });

  const viaTag = (tagEl) => {
    lastGoTo = null;
    ctrl.openFromElement(tagEl, 10, 10);
    menu.onclick({ target: new El("button", "", { go: "comment" }) });
    [chip0, chip1, chip2].forEach(c => c.classList.remove("flash"));
    ctrl.flash(lastGoTo);
    return { ref: lastGoTo.ref, flashed: [chip0, chip1, chip2].map((c, i) => c.classList.contains("flash") ? i : -1).filter(i => i >= 0) };
  };
  assert.deepEqual(viaTag(tag0), { ref: "D1:base:121-121", flashed: [0] });
  assert.deepEqual(viaTag(tag1), { ref: "D1:base:121", flashed: [1] });
  assert.deepEqual(viaTag(tag2), { ref: "D1:head:121", flashed: [2] });

  // Clicking chip0 -> Go to code flashes ONLY b121; clicking chip2 -> Go to code flashes ONLY h121!
  const viaChipToCode = (chipEl) => {
    lastGoTo = null;
    ctrl.openFromElement(chipEl, 10, 10);
    menu.onclick({ target: new El("button", "", { go: "code" }) });
    diffRows.forEach(r => r.classList.remove("flash"));
    ctrl.flash(lastGoTo);
    return diffRows.filter(r => r.classList.contains("flash")).map(r => r.dataset.row);
  };
  assert.deepEqual(viaChipToCode(chip0), ["b121"]);
  assert.deepEqual(viaChipToCode(chip2), ["h121"]);
  assert.equal(api.endLabel(targets[0], "code", "comment", true), "diff D1 · base 121");
  assert.equal(api.endLabel(targets[2], "code", "comment", true), "diff D1 · head 121");

  // Tour 4-tuple focus frames base:121 vs head:121-123 at distinct vertical coordinates.
  const tourMetrics = {
    D1: {
      w: 400, h: 300,
      sideLines: {
        "base:121": meas.lineBox("D1", 121, "base"),
        "head:121": meas.lineBox("D1", 121, "head"),
        "head:123": meas.lineBox("D1", 123, "head"),
      },
    },
  };
  const baseFocus = api.stepItems({ focus: [["D1", "base", 121, 121]] })[0];
  const headFocus = api.stepItems({ focus: [["D1", "head", 121, 123]] })[0];
  const rBase = api.itemRect(baseFocus, pos, tourMetrics);
  const rHead = api.itemRect(headFocus, pos, tourMetrics);
  assert.equal(rBase.y0, 100 - 64);
  assert.equal(rBase.y1, 100 + 20 + 64);
  assert.equal(rHead.y0, 120 - 64);
  assert.equal(rHead.y1, 160 + 20 + 64);

  ctrl.dispose();
});
