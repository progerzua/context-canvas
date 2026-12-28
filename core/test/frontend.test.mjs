// Pure frontend modules (core/frontend/pure/*.ts, compiled with strict TS and zero DOM types) and
// the offline frontend build pipeline (styles.css + esbuild IIFE bundle embedded by renderPage).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  FIT_MAX_SCALE,
  FREE_GAP,
  MAX_ZOOM,
  MIN_ZOOM,
  VIEW_FOR_MAX_SCALE,
  boundsOf,
  clampPopupPos,
  fitToBounds,
  meets,
  overlaps,
  pointToRectDistance,
  rectOf,
  toLocalPoint,
  toWorld,
  union,
  viewCentre,
  zoomAt,
} from "../frontend/dist/pure/geometry.js";
import { escHtml, highlight, parseTargets } from "../frontend/dist/pure/highlight.js";
import { buildLegacyImportPayload, opId, pinId } from "../frontend/dist/pure/ids.js";
import { paneViewKey, projectKey, storageKeys } from "../frontend/dist/pure/keys.js";
import { arrangeLayout, autoLayout, autoRules, packLane, placeFresh } from "../frontend/dist/pure/layout.js";
import { PortDisposedError, createProjectLocalStoreWith } from "../frontend/dist/pure/store.js";
import { sanitizeSvgScope, scopeSvgIds } from "../frontend/dist/pure/svg.js";
import * as stateKernel from "../state/dist/commands.js";
import { chunksOf, formatTourHash, parseTourHash, stepItems, stepParts, stepView, tourNextLabel } from "../frontend/dist/pure/tour.js";
import { buildWiresSvg, computeWire, endBounds, endLabel, endOf, targetY } from "../frontend/dist/pure/wires.js";
import { frontendScript, frontendStyles, renderPage } from "../lib/render.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TSC = join(ROOT, "node_modules", ".bin", "tsc");

test("strict TypeScript: pure frontend (no DOM) and browser entry compile with no errors", () => {
  execFileSync(TSC, ["-p", join(ROOT, "core", "frontend", "tsconfig.pure.json"), "--noEmit"], { stdio: "pipe" });
  execFileSync(TSC, ["-p", join(ROOT, "core", "frontend"), "--noEmit"], { stdio: "pipe" });
});

test("rectOf, union and boundsOf compute exact bounding rectangles", () => {
  const a = rectOf({ x: 10, y: 20 }, { w: 100, h: 50 });
  const b = rectOf({ x: -30, y: 40 }, { w: 60, h: 80 });
  assert.deepEqual(a, { x0: 10, y0: 20, x1: 110, y1: 70 });
  assert.deepEqual(union(a, b), { x0: -30, y0: 20, x1: 110, y1: 120 });
  assert.equal(boundsOf([]), null);
  assert.deepEqual(boundsOf([a]), a);
  assert.deepEqual(boundsOf([a, b]), { x0: -30, y0: 20, x1: 110, y1: 120 });
});

test("meets detects strict overlap and respects margin (FREE_GAP)", () => {
  const a = { x0: 0, y0: 0, x1: 100, y1: 100 };
  const touching = { x0: 100, y0: 0, x1: 200, y1: 100 };
  const inside = { x0: 99, y0: 50, x1: 150, y1: 150 };
  const gap39 = { x0: 139, y0: 0, x1: 239, y1: 100 };
  const gap40 = { x0: 140, y0: 0, x1: 240, y1: 100 };
  assert.equal(meets(a, touching), false);
  assert.equal(meets(a, inside), true);
  assert.equal(meets(a, gap39, FREE_GAP), true);
  assert.equal(meets(a, gap40, FREE_GAP), false);
});

test("overlaps reports every overlapping pair in id order and ignores missing rects", () => {
  const rects = {
    A: { x0: 0, y0: 0, x1: 100, y1: 100 },
    B: { x0: 50, y0: 50, x1: 150, y1: 150 },
    C: { x0: 140, y0: 140, x1: 240, y1: 240 },
    D: { x0: 500, y0: 500, x1: 600, y1: 600 },
  };
  assert.deepEqual(overlaps(["A", "B", "C", "D", "MISSING"], rects), [["A", "B"], ["B", "C"]]);
  assert.deepEqual(overlaps(["A", "D"], rects), []);
});

test("fitToBounds centres bounds in area and matches both fit (1.2) and viewFor (1.15) formulas", () => {
  // Wide bounds constrained by width
  const area = { x0: 28, y0: 100, x1: 1652, y1: 1022 }; // 1624 x 922
  const bounds = { x0: -200, y0: 0, x1: 3048, y1: 500 }; // 3248 x 500 -> s = 0.5
  const v = fitToBounds(bounds, area);
  assert.ok(v);
  assert.equal(v.s, 0.5);
  // Left edge maps to area.x0, right edge maps to area.x1
  assert.equal(v.x + bounds.x0 * v.s, area.x0);
  assert.equal(v.x + bounds.x1 * v.s, area.x1);
  // Vertical centre of bounds maps to vertical centre of area
  assert.equal(v.y + ((bounds.y0 + bounds.y1) / 2) * v.s, (area.y0 + area.y1) / 2);

  // Small bounds capped at maxScale
  const small = { x0: 10, y0: 20, x1: 110, y1: 70 };
  assert.equal(fitToBounds(small, area)?.s, FIT_MAX_SCALE);
  assert.equal(fitToBounds(small, area, VIEW_FOR_MAX_SCALE)?.s, VIEW_FOR_MAX_SCALE);

  // Degenerate bounds or area return null
  assert.equal(fitToBounds({ x0: 0, y0: 0, x1: 0, y1: 50 }, area), null);
  assert.equal(fitToBounds(small, { x0: 10, y0: 10, x1: 10, y1: 100 }), null);
});

test("zoomAt preserves the world point under cursor and clamps to [MIN_ZOOM, MAX_ZOOM]", () => {
  const v0 = { x: 120, y: -40, s: 1 };
  const cursor = { x: 500, y: 300 };
  const before = toWorld(v0, cursor.x, cursor.y);
  const v1 = zoomAt(v0, cursor.x, cursor.y, 1.8);
  const after = toWorld(v1, cursor.x, cursor.y);
  assert.ok(Math.abs(after.x - before.x) < 1e-9);
  assert.ok(Math.abs(after.y - before.y) < 1e-9);
  assert.equal(v1.s, 1.8);

  assert.equal(zoomAt(v0, 0, 0, 100).s, MAX_ZOOM);
  assert.equal(zoomAt(v0, 0, 0, 0.0001).s, MIN_ZOOM);
});

test("toWorld and viewCentre invert camera transform", () => {
  const v = { x: 200, y: 100, s: 2 };
  assert.deepEqual(toWorld(v, 400, 300), { x: 100, y: 100 });
  assert.deepEqual(viewCentre(v, { w: 1000, h: 600 }), { x: 150, y: 100 });
});

test("pointToRectDistance is 0 inside/on edge and Euclidean outside", () => {
  const r = { x0: 10, y0: 20, x1: 110, y1: 70 };
  assert.equal(pointToRectDistance({ x: 50, y: 40 }, r), 0);
  assert.equal(pointToRectDistance({ x: 10, y: 20 }, r), 0);
  assert.equal(pointToRectDistance({ x: 113, y: 74 }, r), 5);
  assert.equal(pointToRectDistance({ x: 50, y: 10 }, r), 10);
});

test("template.html uses /*__STYLES__*/ and /*__FRONTEND__*/ markers without duplicating CSS", () => {
  const tpl = readFileSync(join(ROOT, "core", "template.html"), "utf8");
  assert.match(tpl, /<style>\/\*__STYLES__\*\/<\/style>/);
  assert.match(tpl, /\/\*__FRONTEND__\*\//);
  assert.doesNotMatch(tpl, /--bg:\s*#f4f3ef/);
  assert.match(frontendStyles(), /--bg:\s*#f4f3ef/);
});

test("frontendScript bundles live TS via esbuild as a self-contained IIFE and escapes </script>", () => {
  const code = frontendScript();
  assert.doesNotMatch(code, /<\/script>/i);
  assert.doesNotMatch(code, /^import\s/m);
  assert.doesNotMatch(code, /^export\s/m);
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox);
  const bridge = sandbox.window.__canvasFrontend;
  assert.ok(bridge, "IIFE attaches window.__canvasFrontend");
  assert.equal(bridge.FREE_GAP, FREE_GAP);
  assert.deepEqual({ ...bridge.viewportFitArea(44, { innerWidth: 1680, innerHeight: 1050 }) }, { x0: 28, y0: 100, x1: 1652, y1: 1022 });
  assert.equal(bridge.fitToBounds({ x0: 0, y0: 0, x1: 100, y1: 100 }, { x0: 0, y0: 0, x1: 500, y1: 500 })?.s, FIT_MAX_SCALE);
});

test("renderPage embeds /*__STYLES__*/ and /*__FRONTEND__*/ when present without breaking DATA or script tags", () => {
  const tpl = `<!doctype html><title>__TITLE__</title><style>/*__STYLES__*/</style><style>/*__AUTHORS_CSS__*/</style><script>/*__STATE__*/</script><script>/*__FRONTEND__*/</script><script>const DATA = /*__DATA__*/null;\n</script>`;
  const data = { review: { id: "t", title: "Test", storageKey: "canvas:t" }, authors: [], groups: {}, blocks: [], tours: [], layout: null, arrange: null };
  const html = renderPage(tpl, data);
  assert.equal(html.split("</script>").length, tpl.split("</script>").length);
  assert.match(html, /--bg: #f4f3ef;/);
  assert.match(html, /__canvasFrontend/);
  const i = html.indexOf("const DATA = ") + 13;
  assert.deepEqual(JSON.parse(html.slice(i, html.indexOf(";\n", i))).review, data.review);
});

test("keys: standalone review, workspace review, and project canvas key formulas", () => {
  assert.equal(projectKey(false, "ws", "c1"), null);
  assert.equal(projectKey(true, "ws", "c1"), "ws:canvas:c1");
  assert.equal(projectKey(true, null, "c1"), null);

  const wsReview = storageKeys("canvas:shop-money", false, "canvas-ws:demo", "money");
  assert.equal(wsReview.layout, "canvas:shop-money:layout:v1");
  assert.equal(wsReview.view, "canvas-ws:demo:view:money:v1");
});

test("highlight: Python keywords/defs, Markdown headings/backticks, and literal text escaping", () => {
  const py = highlight("def money(x):\n    return Decimal('0.01') # ok", "py");
  assert.equal(py.length, 2);
  assert.match(py[0], /<span class="t-kw">def<\/span> <span class="t-fn">money<\/span>/);
  assert.match(py[1], /<span class="t-cls">Decimal<\/span>/);
  assert.match(py[1], /<span class="t-com"># ok<\/span>/);

  const md = highlight("# Title\nuse `x < y` here", "md");
  assert.equal(md[0], '<span class="t-h"># Title</span>');
  assert.equal(md[1], 'use <span class="t-tick">`x &lt; y`</span> here');

  const literal = highlight('<div class="x">a & b</div>\nline 2', "text");
  assert.deepEqual(literal, ['&lt;div class="x"&gt;a &amp; b&lt;/div&gt;', "line 2"]);
  assert.equal(escHtml("a < b & c > d"), "a &lt; b &amp; c &gt; d");
});

test("parseTargets extracts line, range, whole-block, and namespaced refs with author fallback", () => {
  const ts = parseTargets([
    { id: "Q1", kind: "comment", author: "reviewer2", html: '<span data-ref="C1:8-9"></span><span data-ref="money/C2:12"></span><span data-ref="D1"></span>' },
    { id: "E1", kind: "explain", html: '<span data-ref="C1:5"></span>' },
    { id: "C1", kind: "code", html: '<span data-ref="C2:1-2"></span>' },
    { id: "C2", kind: "code" },
  ]);
  assert.deepEqual(ts, [
    { from: "Q1", author: "reviewer2", ref: "C1:8-9", key: "C1:8-9", block: "C1", a: 8, b: 9 },
    { from: "Q1", author: "reviewer2", ref: "money/C2:12", key: "money/C2:12", block: "money/C2", a: 12, b: 12 },
    { from: "Q1", author: "reviewer2", ref: "D1", key: "D1", block: "D1", whole: true },
    { from: "E1", author: "explain", ref: "C1:5", key: "C1:5", block: "C1", a: 5, b: 5 },
    { from: "C1", author: "code", ref: "C2:1-2", key: "C2:1-2", block: "C2", a: 1, b: 2 },
  ]);
});

test("wires: targetY, computeWire direction, buildWiresSvg dimming, and arrow end helpers", () => {
  const lineTarget = { from: "Q1", author: "reviewer2", ref: "C1:10-12", block: "C1", a: 10, b: 12 };
  const wholeTarget = { from: "D1", author: "ours", ref: "Q1", block: "Q1", whole: true };
  const lines = { 10: { top: 100, h: 20 }, 12: { top: 140, h: 20 } };
  assert.equal(targetY(lineTarget, { x: 0, y: 50 }, lines), 50 + (100 + 140 + 20) / 2);
  assert.equal(targetY(wholeTarget, { x: 0, y: 50 }), 72);

  // Left-to-right vs right-to-left arrow direction
  const lr = computeWire({ x: 0, y: 0 }, { w: 200, h: 100 }, 40, { x: 500, y: 0 }, { w: 300, h: 200 }, 80);
  assert.equal(lr.toRight, true);
  assert.equal(lr.x1, 200);
  assert.equal(lr.x2, 497);
  assert.ok(lr.d > 0);
  const rl = computeWire({ x: 500, y: 0 }, { w: 200, h: 100 }, 40, { x: 0, y: 0 }, { w: 300, h: 200 }, 80);
  assert.equal(rl.toRight, false);
  assert.equal(rl.x1, 500);
  assert.equal(rl.x2, 303);
  assert.ok(rl.d < 0);

  const pos = { Q1: { x: 500, y: 0 }, C1: { x: 0, y: 0 }, D1: { x: 900, y: 0 } };
  const metrics = {
    Q1: { w: 460, h: 140, chips: { "C1:10-12": 60 } },
    C1: { w: 400, h: 300, lines },
    D1: { w: 460, h: 120, chips: { Q1: 50 } },
  };
  // Only live pairs are rendered; stepSet dims wires outside the step
  const svg = buildWiresSvg([lineTarget, wholeTarget], id => id !== "D1", pos, metrics, new Set(["Q1"]));
  assert.match(svg, /class="wire dim"/);
  assert.match(svg, /data-ti="0"/);
  assert.doesNotMatch(svg, /data-ti="1"/);

  assert.equal(endLabel(lineTarget, "comment", "comment"), "коментар Q1");
  assert.equal(endLabel(lineTarget, "comment", "explain"), "блок Q1");
  assert.equal(endLabel(lineTarget, "code", "comment"), "код C1 · 10–12");
  assert.equal(endLabel(wholeTarget, "code", "comment"), "блок Q1");
  assert.deepEqual(endOf(lineTarget, "code"), { kind: "code", block: "C1", a: 10, b: 12, author: "reviewer2" });
  assert.deepEqual(endBounds(endOf(lineTarget, "code"), pos, metrics), { x0: 0, y0: -120, x1: 400, y1: 380 });
  assert.deepEqual(endBounds(endOf(wholeTarget, "code"), pos, metrics), { x0: 460, y0: -40, x1: 1000, y1: 180 });
});

test("layout: packLane keeps anchor order, merges colliding clusters, and stays >= top", () => {
  // Tall block anchored at 100 and short block anchored at 120: tall stays above short despite smaller want
  const ys = packLane(
    [
      { id: "B", want: 110, anchor: 120 },
      { id: "A", want: 10, anchor: 100 },
    ],
    50,
    id => (id === "A" ? 200 : 80),
  );
  assert.ok(ys.A >= 50, `A above top: ${ys.A}`);
  assert.ok(ys.B >= ys.A + 200 + 40, `overlap: A=${ys.A}, B=${ys.B}`);
});

test("layout: autoRules places explanations on top, code in columns, wide comment without covering next column", () => {
  const blocks = [
    { id: "E1", kind: "explain", html: "" },
    { id: "C1", kind: "code", path: "a.py", lang: "py", segments: [] },
    { id: "C2", kind: "code", group: "col2", path: "b.py", lang: "py", segments: [] },
    { id: "Q1", kind: "comment", author: "a", html: "" },
  ];
  const targets = [{ from: "Q1", author: "a", ref: "C1:5", block: "C1", a: 5, b: 5 }];
  const metrics = {
    E1: { w: 560, h: 200 },
    C1: { w: 400, h: 500, lines: { 5: { top: 100, h: 20 } } },
    C2: { w: 400, h: 300 },
    Q1: { w: 1100, h: 150 },
  };
  const pos = autoRules({
    blocks,
    targets,
    groups: { col2: { place: "column" } },
    arrange: null,
    metrics,
    live: new Set(["E1", "C1", "C2", "Q1"]),
  });
  const rects = Object.fromEntries(Object.entries(pos).map(([id, p]) => [id, rectOf(p, metrics[id])]));
  assert.deepEqual(overlaps(Object.keys(pos), rects), []);
  assert.ok(pos.E1.y < pos.C1.y);
  assert.ok(pos.Q1.x >= pos.C1.x + metrics.C1.w);
  assert.ok(pos.C2.x >= pos.Q1.x + metrics.Q1.w, "wide comment lane pushes next column right");
});

test("layout: arrangeLayout + autoLayout puts unarranged blocks below arranged part with zero overlaps", () => {
  const blocks = [
    { id: "E1", kind: "explain", html: "" },
    { id: "C1", kind: "code", path: "a.py", lang: "py", segments: [] },
    { id: "Q1", kind: "comment", author: "a", html: "" },
    { id: "Q2", kind: "comment", author: "a", html: "" },
    { id: "E2", kind: "explain", html: "" },
  ];
  const metrics = {
    E1: { w: 560, h: 180 },
    C1: { w: 420, h: 600, lines: { 10: { top: 120, h: 20 }, 20: { top: 320, h: 20 } } },
    Q1: { w: 460, h: 160 },
    Q2: { w: 460, h: 160 },
    E2: { w: 560, h: 140 },
  };
  const input = {
    blocks,
    targets: [],
    groups: {},
    arrange: {
      rows: [["E1"]],
      columns: [["C1"]],
      near: [
        { id: "Q2", block: "C1", a: 20, b: 20 },
        { id: "Q1", block: "C1", a: 10, b: 10 },
      ],
    },
    metrics,
    live: new Set(blocks.map(b => b.id)),
  };
  const arr = arrangeLayout(input);
  assert.ok(arr.Q1.x >= arr.C1.x + metrics.C1.w);
  assert.ok(arr.Q1.y < arr.Q2.y, "near blocks keep line order");

  const all = autoLayout(input);
  const rects = Object.fromEntries(Object.entries(all).map(([id, p]) => [id, rectOf(p, metrics[id])]));
  assert.deepEqual(overlaps(Object.keys(all), rects), []);
  assert.ok(all.E2.y >= Math.max(arr.C1.y + metrics.C1.h, arr.Q2.y + metrics.Q2.h) + 300);
});

test("layout: placeFresh keeps stored blocks fixed and moves a new group as one piece off overlaps", () => {
  const blocks = [
    { id: "A", kind: "explain", html: "" },
    { id: "G1", kind: "explain", group: "newg", html: "" },
    { id: "G2", kind: "explain", group: "newg", html: "" },
  ];
  const blocksById = Object.fromEntries(blocks.map(b => [b.id, b]));
  const metrics = { A: { w: 400, h: 200 }, G1: { w: 300, h: 150 }, G2: { w: 300, h: 150 } };
  const initial = { A: { x: 0, y: 0 }, G1: { x: 50, y: 20 }, G2: { x: 410, y: 20 } };
  const next = placeFresh(initial, {
    blocksById,
    metrics,
    live: new Set(["A", "G1", "G2"]),
    stored: { A: { x: 0, y: 0 } },
    bakedLayout: null,
  });
  // Input is not mutated; stored block A does not move
  assert.deepEqual(initial.G1, { x: 50, y: 20 });
  assert.deepEqual(next.A, { x: 0, y: 0 });
  // Group moves as one piece (relative offset preserved) and has no overlap with A
  assert.equal(next.G2.x - next.G1.x, initial.G2.x - initial.G1.x);
  assert.equal(next.G2.y - next.G1.y, initial.G2.y - initial.G1.y);
  const rects = Object.fromEntries(Object.entries(next).map(([id, p]) => [id, rectOf(p, metrics[id])]));
  assert.deepEqual(overlaps(["A", "G1", "G2"], rects), []);
});

test("tour: stepItems, chunksOf tall blocks, stepParts splitting far items, stepView, and hash roundtrip", () => {
  assert.deepEqual(stepItems({ focus: ["E1", ["C1", 8, 9]] }), [{ id: "E1" }, { id: "C1", a: 8, b: 9 }]);

  const area = { x0: 20, y0: 90, x1: 1200, y1: 790 }; // 1180 x 700
  // Tall block (2500 px) is chunked into overlapping screenfuls
  const tall = { x0: 0, y0: 0, x1: 500, y1: 2500 };
  const chunks = chunksOf(tall, area);
  assert.ok(chunks.length >= 3, `expected >= 3 chunks, got ${chunks.length}`);
  assert.equal(chunks[0].y0, 0);
  assert.equal(chunks.at(-1).y1, 2500);
  assert.ok(chunks[1].y0 < chunks[0].y1, "adjacent chunks overlap slightly for continuity");

  // Two close items stay in one part; a far item splits into a second part
  const pos = { E1: { x: 0, y: 0 }, Q1: { x: 520, y: 0 }, C1: { x: 3000, y: 0 } };
  const metrics = {
    E1: { w: 460, h: 300 },
    Q1: { w: 460, h: 250 },
    C1: { w: 420, h: 400, lines: { 10: { top: 80, h: 20 }, 12: { top: 120, h: 20 } } },
  };
  const step = { focus: ["E1", "Q1", ["C1", 10, 12]] };
  const parts = stepParts(step, pos, metrics, area);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0].its.map(x => x.id), ["E1", "Q1"]);
  assert.deepEqual(parts[1].its.map(x => x.id), ["C1"]);
  const v0 = stepView(step, 0, pos, metrics, area);
  assert.ok(v0 && v0.s >= 0.85);

  assert.deepEqual(parseTourHash("#theme=dark&tour=base&step=3"), { id: "base", stepIndex: 2 });
  assert.equal(parseTourHash("#theme=dark"), null);
  assert.equal(formatTourHash("#theme=dark&focus=C1", "base", 2), "#theme=dark&tour=base&step=3");
  assert.equal(formatTourHash("#theme=dark&tour=base&step=3", null, 0), "#theme=dark");
  assert.equal(tourNextLabel(0, 2, false, null), "Далі: частина 2 ›");
  assert.equal(tourNextLabel(1, 2, false, null), "Далі ›");
  assert.equal(tourNextLabel(0, 1, true, "Другий"), "Далі: тур «Другий» ›");
  assert.equal(tourNextLabel(0, 1, true, null), "Завершити ✓");
});

test("ids & buildLegacyImportPayload: short valid ids, oldPositionsDone skips coordinates, pins imported once", () => {
  for (let i = 0; i < 50; i++) {
    const cid = opId();
    const pid = pinId();
    assert.match(cid, /^m-[\w-]+$/);
    assert.ok(cid.length <= 120);
    assert.match(pid, /^p-[\w-]+$/);
    assert.ok(pid.length <= 60);
  }

  const validBlocks = new Set(["C1", "c/C1", "E1"]);
  const rawLayout = { C1: { x: 10.4, y: 20.6 }, "c/C1": { x: 50, y: 60 }, bad: { x: 1, y: 2 }, E1: { x: NaN, y: 0 } };
  const rawPins = [{ n: 1, x: 11.2, y: 22.8, note: "check" }, { x: "bad", y: 0, note: "" }];

  // First migration: imports valid positions (except blocks already manual) and valid pins
  const full = buildLegacyImportPayload(rawLayout, rawPins, {
    oldPositionsDone: false,
    validBlocks,
    hasManual: id => id === "c/C1",
  });
  assert.deepEqual(full, {
    positions: { C1: { x: 10, y: 21 } },
    pins: [{ x: 11, y: 23, note: "check" }],
  });

  // Old coordinate flag already set: never re-applies positions, imports only pins
  const pinsOnly = buildLegacyImportPayload(rawLayout, rawPins, {
    oldPositionsDone: true,
    validBlocks,
    hasManual: () => false,
  });
  assert.deepEqual(pinsOnly, {
    positions: {},
    pins: [{ x: 11, y: 23, note: "check" }],
  });

  // Nothing to import returns null (avoids spurious rev bump)
  assert.equal(
    buildLegacyImportPayload(null, [], { oldPositionsDone: false, validBlocks, hasManual: () => false }),
    null,
  );
  assert.equal(
    buildLegacyImportPayload(rawLayout, null, { oldPositionsDone: true, validBlocks, hasManual: () => false }),
    null,
  );
});

test("pure/store: shared CanvasStatePort broadcasts to all panes, keeps unplace per-canvas, and completes after initiator dispose", async () => {
  const queue = [];
  let failPersist = false;
  const store = createProjectLocalStoreWith(
    stateKernel,
    {
      id: "shop",
      title: "Shop",
      canvases: [
        { id: "overview", title: "Overview", placements: [{ block: "C1" }, { block: "E1" }] },
        { id: "other", title: "Other", placements: [{ block: "C1" }] },
      ],
    },
    ["C1", "E1", "T1"],
    {
      persist: () => {
        if (failPersist) throw new Error("disk full");
      },
      schedule: fn => queue.push(fn),
    },
  );
  const flush = () => {
    while (queue.length) queue.shift()();
  };

  const sharedPort = store.forCanvas("shop", "overview");
  const portOther = store.forCanvas("shop", "other");
  const seenA = [];
  const seenB = [];
  const seenOther = [];
  const offA = sharedPort.subscribe(snap => {
    assert.equal("result" in snap, false, "subscribers receive confirmed CanvasSnapshot only, never Result");
    seenA.push(snap.rev);
  });
  const offB = sharedPort.subscribe(snap => seenB.push(snap.rev));
  portOther.subscribe(snap => seenOther.push(snap.rev));
  assert.equal(store.subscriberCount("shop", "overview"), 2);

  // Move from A reaches both A and B as snapshot only; Result goes only to initiator via send().
  const p1 = sharedPort.send({
    kind: "move",
    id: "cmd-1",
    project: "shop",
    canvas: "overview",
    block: "C1",
    expect: null,
    to: { x: 100, y: 200 },
  });
  flush();
  const out1 = await p1;
  assert.equal(out1.result.ok, true);
  assert.equal(out1.result.kind, "move");
  assert.deepEqual(seenA, [1]);
  assert.deepEqual(seenB, [1]);
  assert.deepEqual(seenOther, []);
  assert.deepEqual(sharedPort.getSnapshot().placements.C1.manual, { x: 100, y: 200 });

  // Foreign canvas command AND global commands (project.create, canvas.create) are refused on a canvas-bound port.
  const pForeign = sharedPort.send({
    kind: "unplace",
    id: "cmd-foreign",
    project: "shop",
    canvas: "other",
    block: "C1",
  });
  const pGlobalProj = sharedPort.send({
    kind: "project.create",
    id: "cmd-global-proj",
    title: "Forbidden",
    set: "shop",
  });
  const pGlobalCanvas = sharedPort.send({
    kind: "canvas.create",
    id: "cmd-global-canvas",
    project: "shop",
    title: "Forbidden Canvas",
  });
  flush();
  const [outForeign, outGlobalProj, outGlobalCanvas] = await Promise.all([pForeign, pGlobalProj, pGlobalCanvas]);
  assert.equal(outForeign.result.ok, false);
  assert.equal(outForeign.result.reason, "bad-command");
  assert.equal(outGlobalProj.result.ok, false);
  assert.equal(outGlobalProj.result.reason, "bad-command");
  assert.equal(outGlobalCanvas.result.ok, false);
  assert.equal(outGlobalCanvas.result.reason, "bad-command");
  assert.equal(store.getState().projects.length, 1);
  assert.equal(store.getState().projects[0].canvases.length, 2);
  assert.ok(portOther.getSnapshot().placements.C1);

  // Storage failure returns "storage" refusal without advancing rev; retry with same id succeeds.
  failPersist = true;
  const pFail = sharedPort.send({
    kind: "pin.add",
    id: "cmd-pin-1",
    project: "shop",
    canvas: "overview",
    pin: { id: "p1", x: 10, y: 20, note: "check" },
  });
  flush();
  const outFail = await pFail;
  assert.equal(outFail.result.ok, false);
  assert.equal(outFail.result.reason, "storage");
  assert.equal(sharedPort.getSnapshot().rev, 1);

  failPersist = false;
  const pRetry = sharedPort.send({
    kind: "pin.add",
    id: "cmd-pin-1",
    project: "shop",
    canvas: "overview",
    pin: { id: "p1", x: 10, y: 20, note: "check" },
  });
  flush();
  const outRetry = await pRetry;
  assert.equal(outRetry.result.ok, true);
  assert.equal(sharedPort.getSnapshot().pins.length, 1);

  // Command already accepted by the store finishes even after initiator pane B unsubscribes;
  // sharedPort stays alive for pane A because only its owner closes it.
  const pAfterDispose = sharedPort.send({
    kind: "unplace",
    id: "cmd-unplace-1",
    project: "shop",
    canvas: "overview",
    block: "C1",
  });
  offB();
  offB(); // idempotent unsubscribe
  assert.equal(store.subscriberCount("shop", "overview"), 1);
  flush();
  const outAfterDispose = await pAfterDispose;
  assert.equal(outAfterDispose.result.ok, true);
  assert.equal(sharedPort.getSnapshot().placements.C1, undefined);
  assert.ok(portOther.getSnapshot().placements.C1, "other canvas placement stays intact");
  assert.deepEqual(seenB, [1, 2], "unsubscribed pane B receives no further notifications");
  assert.deepEqual(seenA, [1, 2, 3], "pane A keeps receiving updates on the shared port");

  // External dispatch (agent / CLI) updates remaining subscribed pane A.
  const pExt = store.dispatch({
    kind: "place",
    id: "cmd-ext-place",
    project: "shop",
    canvas: "overview",
    block: "C1",
  });
  flush();
  const outExt = await pExt;
  assert.equal(outExt.result.ok, true);
  assert.deepEqual(sharedPort.getSnapshot().placements.C1.manual, { x: 100, y: 200 });
  assert.deepEqual(seenA, [1, 2, 3, 4]);

  // Owner closing the shared port settles any awaiting send() explicitly with PortDisposedError
  // WITHOUT cancelling a command already accepted by the store.
  const ownerPort = store.forCanvas("shop", "overview");
  const pendingSend = ownerPort.send({
    kind: "move",
    id: "cmd-owner-dispose",
    project: "shop",
    canvas: "overview",
    block: "C1",
    expect: { x: 100, y: 200 },
    to: { x: 320, y: 420 },
  });
  ownerPort.dispose();
  await assert.rejects(
    pendingSend,
    err => err instanceof PortDisposedError && err.code === "port-disposed" && err.commandId === "cmd-owner-dispose",
  );
  // Sending on an already-disposed port rejects immediately with PortDisposedError.
  await assert.rejects(
    ownerPort.send({
      kind: "move",
      id: "cmd-after-dispose",
      project: "shop",
      canvas: "overview",
      block: "C1",
      expect: { x: 320, y: 420 },
      to: { x: 1, y: 2 },
    }),
    err => err instanceof PortDisposedError && err.commandId === "cmd-after-dispose",
  );
  // The store still executes the already-accepted command and notifies remaining subscribers (pane A).
  flush();
  assert.deepEqual(store.getSnapshot("shop", "overview").placements.C1.manual, { x: 320, y: 420 });
  assert.deepEqual(seenA, [1, 2, 3, 4, 5]);

  // Owner closing the shared port cleans up any remaining subscriptions cleanly.
  offA();
  offA();
  sharedPort.dispose();
  sharedPort.dispose();
  assert.equal(store.subscriberCount("shop", "overview"), 0);
  portOther.dispose();
  assert.equal(store.subscriberCount("shop", "other"), 0);
});

test("container-relative geometry: toLocalPoint and clampPopupPos keep offset panes accurate", () => {
  const origin = { x: 640, y: 48 };
  const local = toLocalPoint(840, 248, origin);
  assert.deepEqual(local, { x: 200, y: 200 });

  // Zoom around a client point in an offset pane preserves the world point under cursor
  const v0 = { x: 50, y: -20, s: 1 };
  const wBefore = toWorld(v0, local.x, local.y);
  const v1 = zoomAt(v0, local.x, local.y, 1.5);
  const wAfter = toWorld(v1, local.x, local.y);
  assert.ok(Math.abs(wAfter.x - wBefore.x) < 1e-9);
  assert.ok(Math.abs(wAfter.y - wBefore.y) < 1e-9);

  // Popup near right/bottom edge clamps inside the pane container
  assert.deepEqual(clampPopupPos(560, 480, { w: 280, h: 140 }, { w: 600, h: 500 }), { x: 312, y: 352 });
  // Popup near top-left respects margin
  assert.deepEqual(clampPopupPos(-10, -5, { w: 280, h: 140 }, { w: 600, h: 500 }), { x: 8, y: 8 });
});

test("paneViewKey distinguishes paneId from canvasId while keeping single-pane compatibility", () => {
  assert.equal(paneViewKey("ws", "shop~overview"), "ws:view:shop~overview:v1");
  assert.equal(paneViewKey("ws", "shop~overview", "left"), "ws:view:shop~overview:pane:left:v1");
  assert.equal(paneViewKey("ws", "shop~overview", "right"), "ws:view:shop~overview:pane:right:v1");
  assert.equal(
    storageKeys("project:shop", true, "ws", "shop~overview", "right").view,
    "ws:view:shop~overview:pane:right:v1",
  );
  assert.equal(
    storageKeys("project:shop", true, "ws", "shop~overview").view,
    "ws:view:shop~overview:v1",
  );
});

test("scopeSvgIds isolates SVG markers, clipPaths, and hrefs per pane without touching non-SVG HTML", () => {
  const html =
    '<div id="keep">ok</div>' +
    '<svg viewBox="0 0 100 50">' +
    '<defs><marker id="arr"><path d="M0,0 L4,2 L0,4 z"/></marker><clipPath id="cp1"><rect width="50" height="50"/></clipPath></defs>' +
    '<path marker-end="url(#arr)" clip-path="url(\'#cp1\')" d="M0,10 L90,10"/>' +
    '<use href="#arr" xlink:href="#cp1"/>' +
    '<a href="#external">link</a>' +
    "</svg>";
  const left = scopeSvgIds(html, "pane:left");
  const right = scopeSvgIds(html, "pane:right");

  assert.equal(sanitizeSvgScope("pane:left"), "pane-left");
  assert.equal(sanitizeSvgScope("123"), "p-123");
  assert.match(left, /<div id="keep">ok<\/div>/);
  assert.match(left, /<marker id="pane-left-arr">/);
  assert.match(left, /<clipPath id="pane-left-cp1">/);
  assert.match(left, /marker-end="url\(#pane-left-arr\)"/);
  assert.match(left, /clip-path="url\('#pane-left-cp1'\)"/);
  assert.match(left, /href="#pane-left-arr"/);
  assert.match(left, /xlink:href="#pane-left-cp1"/);
  assert.match(left, /<a href="#external">link<\/a>/, "undeclared fragment href stays untouched");
  assert.match(right, /<marker id="pane-right-arr">/);
  assert.notEqual(left, right);
  assert.equal(scopeSvgIds("<p>no svg here</p>", "pane-a"), "<p>no svg here</p>");
});
