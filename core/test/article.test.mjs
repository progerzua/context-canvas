// The Sequential article: the pure reading-place rules (core/frontend/pure/reading-anchor.ts), the scope of its
// CSS, and that the DOM module bundles. The article in a browser is checked in Chrome, not here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { Restore, SCROLL_KEYS, scrollFor, visibleAnchor } from "../frontend/dist/pure/reading-anchor.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BOXES = [{ key: "a", top: 0, height: 100 }, { key: "b", top: 100, height: 300 }, { key: "c", top: 400, height: 50 }];

test("visibleAnchor: the first item whose bottom is below the panel's top, and its top's distance from it", () => {
  assert.deepEqual(visibleAnchor(BOXES, 0), { key: "a", offset: 0 });
  assert.deepEqual(visibleAnchor(BOXES, 99), { key: "a", offset: -99 });
  assert.deepEqual(visibleAnchor(BOXES, 100), { key: "b", offset: 0 });
  assert.deepEqual(visibleAnchor(BOXES, 250), { key: "b", offset: -150 });
  assert.deepEqual(visibleAnchor(BOXES, 900), { key: "c", offset: -500 }, "past the end: the last");
  assert.equal(visibleAnchor([], 0), null);
});

test("scrollFor: the item back at its offset, within the scrollable range", () => {
  assert.equal(scrollFor(400, -20, 2000, 500), 420);
  assert.equal(scrollFor(400, 30, 2000, 500), 370);
  assert.equal(scrollFor(10, 30, 2000, 500), 0, "not above the start");
  assert.equal(scrollFor(1900, 0, 2000, 500), 1500, "not past the end");
  assert.equal(scrollFor(100, 0, 300, 500), 0, "nothing to scroll");
});

const m = o => ({ top: 400, scrollHeight: 2000, clientHeight: 500, scrollTop: 0, pending: 0, quietFor: 10_000, ...o });

test("Restore: scrolls to the place, waits for late material and a resizing layout, then is done", () => {
  const r = new Restore("c", -20, 800);
  assert.deepEqual(r.step(m({})), { kind: "scroll", to: 420 });
  assert.deepEqual(r.step(m({ scrollTop: 420, pending: 1 })), { kind: "wait" }, "material still loading");
  // The material above loaded: the item moved down by 200; the restoration follows it.
  assert.deepEqual(r.step(m({ top: 600, scrollTop: 420, pending: 0, quietFor: 0 })), { kind: "scroll", to: 620 });
  assert.deepEqual(r.step(m({ top: 600, scrollTop: 620, quietFor: 100 })), { kind: "wait" }, "the layout is still moving");
  assert.deepEqual(r.step(m({ top: 600, scrollTop: 620 })), { kind: "done", reason: "settled" });
  assert.equal(r.finished, true);
  assert.deepEqual(r.step(m({ top: 900 })), { kind: "done", reason: "settled" }, "done stays done");
});

test("Restore: the reader's own scroll wins and is never fought", () => {
  const r = new Restore("c", 0);
  assert.equal(r.step(m({ pending: 2 })).kind, "scroll");
  assert.deepEqual(r.reader(), { kind: "done", reason: "reader" });
  assert.deepEqual(r.step(m({ top: 999, scrollTop: 37 })), { kind: "done", reason: "reader" }, "no scroll after the reader moved");
  for (const k of ["ArrowDown", "PageUp", "End", " "]) assert.ok(SCROLL_KEYS.has(k));
  assert.equal(SCROLL_KEYS.has("Tab"), false);
});

test("Restore: clipped by the end of the content, it waits while material loads; the start and a gone item", () => {
  const r = new Restore("c", 0);
  // The content is short for now: the best is the end; more is loading.
  assert.deepEqual(r.step(m({ top: 1900, scrollHeight: 2000, scrollTop: 0, pending: 1 })), { kind: "scroll", to: 1500 });
  assert.deepEqual(r.step(m({ top: 1900, scrollHeight: 2000, scrollTop: 1500, pending: 1 })), { kind: "wait" });
  assert.deepEqual(r.step(m({ top: 1900, scrollHeight: 3000, scrollTop: 1500, pending: 0, quietFor: 0 })), { kind: "scroll", to: 1900 });
  const s = new Restore(null, 0);
  assert.deepEqual(s.step(m({ scrollTop: 300 })), { kind: "scroll", to: 0 });
  assert.deepEqual(s.step(m({})), { kind: "done", reason: "start" });
  assert.deepEqual(new Restore("x", 0).step(m({ top: null })), { kind: "done", reason: "gone" });
});

test("article.css styles nothing outside .sq-article", () => {
  const css = readFileSync(join(ROOT, "core", "frontend", "article.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap(x => x[1].split(",")).map(x => x.trim()).filter(Boolean);
  assert.ok(selectors.length > 20);
  for (const sel of selectors) assert.match(sel, /^\.sq-article(\s|$|\s*\*)/, sel);
  assert.doesNotMatch(css, /\.tile-host|:root|(^|[\s,>+~}])(body|html)\b/, "no shared or global selectors");
});

test("the article and the material stand-in bundle for the browser, with no global DOM ids", () => {
  for (const entry of ["article.ts", "material-stub.ts"]) {
    const out = buildSync({ entryPoints: [join(ROOT, "core", "frontend", entry)], bundle: true, write: false, format: "esm", logLevel: "silent" });
    assert.equal(out.errors.length, 0);
    const js = out.outputFiles[0].text;
    assert.doesNotMatch(js, /getElementById|\.id\s*=(?!=)|setAttribute\("id"/, `${entry}: no global ids`);
  }
});
