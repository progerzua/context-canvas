// Pure tiling tree: split, close, focus, temporary maximize, resize limits, and persisted layout.
// No DOM. The module under test is compiled from core/frontend/pure/tiling.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAX_TREE_DEPTH,
  MIN_PANE_PX,
  MIN_RATIO,
  TILING_VERSION,
  clearMaximized,
  closePane,
  collectionChangeKind,
  createTiling,
  focusPane,
  setPaneKind,
  setPaneView,
  leavesOf,
  loadTiling,
  maximizePane,
  measureLayout,
  measurePanes,
  resizeSplit,
  saveTiling,
  splitPane,
} from "../frontend/dist/pure/tiling.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TSC = join(ROOT, "node_modules", ".bin", "tsc");

const shop = (canvasId) => ({ projectId: "shop", canvasId });

function take(result) {
  assert.equal(result.ok, true, result.ok ? "" : result.reason);
  return result.tiling;
}

function refuse(result, reason) {
  assert.equal(result.ok, false);
  assert.equal(result.reason, reason);
}

function unchanged(tiling, run) {
  const before = structuredClone(tiling);
  const result = run();
  assert.deepEqual(tiling, before);
  return result;
}

test("tiling model compiles as strict DOM-free TypeScript", () => {
  execFileSync(TSC, ["-p", join(ROOT, "core", "frontend", "tsconfig.pure.json"), "--noEmit"], { stdio: "pipe" });
});

test("a new tiling is one focused leaf and is not maximized", () => {
  const tiling = take(createTiling("pane-a", shop("overview")));
  assert.deepEqual(tiling.root, { kind: "leaf", paneId: "pane-a", view: { ...shop("overview"), kind: "spatial" } });
  assert.equal(tiling.focusedPaneId, "pane-a");
  assert.equal(tiling.maximizedPaneId, null);
  assert.deepEqual(leavesOf(tiling).map((leaf) => leaf.paneId), ["pane-a"]);
  refuse(createTiling("", shop("overview")), "invalid");
  refuse(createTiling("pane-a", { projectId: "", canvasId: "overview" }), "invalid");
  refuse(createTiling("pane-a", { projectId: "shop", canvasId: "" }), "invalid");
});

test("row split keeps the pane on the left and puts the new pane on the right", () => {
  const tiling = take(createTiling("pane-a", shop("overview")));
  const split = unchanged(tiling, () => splitPane(tiling, "pane-a", "row", "pane-b"));
  const next = take(split);
  assert.equal(next.root.kind, "split");
  assert.equal(next.root.direction, "row");
  assert.equal(next.root.ratio, 0.5);
  assert.equal(next.root.children[0].paneId, "pane-a");
  assert.equal(next.root.children[1].paneId, "pane-b");
  assert.deepEqual(next.root.children[1].view, { ...shop("overview"), kind: "spatial" });
  assert.equal(next.focusedPaneId, "pane-a");
  assert.deepEqual(leavesOf(next).map((leaf) => leaf.paneId), ["pane-a", "pane-b"]);
});

test("column split keeps the pane on top and puts the new pane below", () => {
  const tiling = take(createTiling("pane-a", shop("overview")));
  const next = take(splitPane(tiling, "pane-a", "column", "pane-b"));
  assert.equal(next.root.direction, "column");
  assert.equal(next.root.children[0].paneId, "pane-a");
  assert.equal(next.root.children[1].paneId, "pane-b");
});

test("nested splits keep every original pane id and reach four panes in both directions", () => {
  let tiling = take(createTiling("pane-a", shop("overview")));
  tiling = take(splitPane(tiling, "pane-a", "row", "pane-b"));
  tiling = take(splitPane(tiling, "pane-b", "column", "pane-c"));
  tiling = take(splitPane(tiling, "pane-a", "column", "pane-d"));
  assert.equal(tiling.root.direction, "row");
  assert.equal(tiling.root.children[0].direction, "column");
  assert.equal(tiling.root.children[0].children[0].paneId, "pane-a");
  assert.equal(tiling.root.children[0].children[1].paneId, "pane-d");
  assert.equal(tiling.root.children[1].direction, "column");
  assert.equal(tiling.root.children[1].children[0].paneId, "pane-b");
  assert.equal(tiling.root.children[1].children[1].paneId, "pane-c");
  assert.deepEqual(leavesOf(tiling).map((leaf) => [leaf.paneId, leaf.view.canvasId]), [
    ["pane-a", "overview"],
    ["pane-d", "overview"],
    ["pane-b", "overview"],
    ["pane-c", "overview"],
  ]);
});

test("split refuses an unknown pane and a duplicate pane id without changing the tree", () => {
  const tiling = take(splitPane(take(createTiling("pane-a", shop("overview"))), "pane-a", "row", "pane-b"));
  refuse(unchanged(tiling, () => splitPane(tiling, "missing", "row", "pane-c")), "unknown-pane");
  refuse(unchanged(tiling, () => splitPane(tiling, "pane-a", "row", "pane-b")), "duplicate-id");
  refuse(unchanged(tiling, () => splitPane(tiling, "pane-a", "row", "")), "invalid");
  refuse(unchanged(tiling, () => splitPane(tiling, "pane-a", "grid", "pane-c")), "invalid");
});

test("closing a pane folds its parent and the surviving sibling keeps its identity", () => {
  let tiling = take(createTiling("pane-a", shop("overview")));
  tiling = take(splitPane(tiling, "pane-a", "row", "pane-b"));
  tiling = take(splitPane(tiling, "pane-b", "column", "pane-c"));
  const closed = take(closePane(tiling, "pane-c"));
  assert.equal(closed.root.direction, "row");
  assert.equal(closed.root.children[0].paneId, "pane-a");
  assert.equal(closed.root.children[1].paneId, "pane-b");
  assert.equal(closed.root.children[1].kind, "leaf");
  assert.equal(closed.focusedPaneId, "pane-a");
});

test("closing the focused pane moves focus to the surviving sibling, or its top-left leaf", () => {
  let tiling = take(createTiling("pane-a", shop("overview")));
  tiling = take(splitPane(tiling, "pane-a", "row", "pane-b"));
  tiling = take(focusPane(tiling, "pane-b"));
  assert.equal(take(closePane(tiling, "pane-b")).focusedPaneId, "pane-a");

  tiling = take(splitPane(tiling, "pane-b", "column", "pane-c"));
  tiling = take(focusPane(tiling, "pane-b"));
  const closed = take(closePane(tiling, "pane-b"));
  assert.equal(closed.root.kind, "split");
  assert.equal(closed.root.direction, "row");
  assert.equal(closed.root.children[1].paneId, "pane-c");
  assert.equal(closed.focusedPaneId, "pane-c");

  tiling = take(splitPane(take(createTiling("pane-a", shop("overview"))), "pane-a", "row", "pane-b"));
  tiling = take(splitPane(tiling, "pane-b", "column", "pane-c"));
  tiling = take(splitPane(tiling, "pane-c", "row", "pane-d"));
  tiling = take(focusPane(tiling, "pane-a"));
  const nested = take(closePane(tiling, "pane-a"));
  assert.equal(nested.focusedPaneId, "pane-b");
  tiling = take(focusPane(nested, "pane-b"));
  assert.equal(take(closePane(tiling, "pane-b")).focusedPaneId, "pane-c");
});

test("closing a pane that is not focused leaves focus where it was", () => {
  let tiling = take(createTiling("pane-a", shop("overview")));
  tiling = take(splitPane(tiling, "pane-a", "row", "pane-b"));
  tiling = take(focusPane(tiling, "pane-a"));
  assert.equal(take(closePane(tiling, "pane-b")).focusedPaneId, "pane-a");
});

test("the last pane cannot be closed", () => {
  const tiling = take(createTiling("pane-a", shop("overview")));
  refuse(unchanged(tiling, () => closePane(tiling, "pane-a")), "last-pane");
  refuse(unchanged(tiling, () => closePane(tiling, "missing")), "unknown-pane");
});

test("focus and temporary maximize address a live leaf and do not rewrite ratios", () => {
  let tiling = take(splitPane(take(createTiling("pane-a", shop("overview"))), "pane-a", "row", "pane-b"));
  const ratio = tiling.root.ratio;
  tiling = take(focusPane(tiling, "pane-b"));
  assert.equal(tiling.focusedPaneId, "pane-b");
  tiling = take(maximizePane(tiling, "pane-b"));
  assert.equal(tiling.maximizedPaneId, "pane-b");
  assert.equal(tiling.root.ratio, ratio);
  assert.equal(tiling.root.children[0].paneId, "pane-a");
  tiling = take(maximizePane(tiling, "pane-a"));
  assert.equal(tiling.maximizedPaneId, "pane-a");
  tiling = take(clearMaximized(tiling));
  assert.equal(tiling.maximizedPaneId, null);
  assert.equal(tiling.root.ratio, ratio);
  refuse(unchanged(tiling, () => focusPane(tiling, "missing")), "unknown-pane");
  refuse(unchanged(tiling, () => maximizePane(tiling, "missing")), "unknown-pane");
});

test("closing the maximized pane clears maximize and another close keeps it", () => {
  let tiling = take(splitPane(take(createTiling("pane-a", shop("overview"))), "pane-a", "row", "pane-b"));
  tiling = take(splitPane(tiling, "pane-b", "column", "pane-c"));
  tiling = take(maximizePane(tiling, "pane-c"));
  assert.equal(take(closePane(tiling, "pane-a")).maximizedPaneId, "pane-c");
  assert.equal(take(closePane(tiling, "pane-c")).maximizedPaneId, null);
});

test("resize clamps the first child's share to the ratio band when no container is given", () => {
  const tiling = take(splitPane(take(createTiling("pane-a", shop("overview"))), "pane-a", "row", "pane-b"));
  assert.equal(MIN_RATIO, 0.15);
  const low = resizeSplit(tiling, [], 0.01);
  assert.equal(low.ok, true);
  assert.equal(low.tiling.root.ratio, MIN_RATIO);
  assert.equal(low.minSatisfied, true);
  assert.equal(take(resizeSplit(tiling, [], 0.99)).root.ratio, 1 - MIN_RATIO);
  assert.equal(take(resizeSplit(tiling, [], 0.4)).root.ratio, 0.4);
  refuse(unchanged(tiling, () => resizeSplit(tiling, [], Number.NaN)), "invalid-ratio");
  refuse(unchanged(tiling, () => resizeSplit(tiling, [0], 0.4)), "not-a-split");
});

test("resize keeps both panes at least MIN_PANE_PX inside the given span", () => {
  const tiling = take(splitPane(take(createTiling("pane-a", shop("overview"))), "pane-a", "row", "pane-b"));
  assert.equal(MIN_PANE_PX, 240);
  const metrics = { width: 1000, height: 800 };
  const low = resizeSplit(tiling, [], 0.1, metrics);
  assert.equal(low.ok, true);
  assert.equal(low.minSatisfied, true);
  assert.equal(low.tiling.root.ratio, 240 / 1000);
  const high = resizeSplit(tiling, [], 0.9, metrics);
  assert.equal(high.ok, true);
  assert.equal(high.tiling.root.ratio, 1 - 240 / 1000);
  assert.equal(take(resizeSplit(tiling, [], 0.5, metrics)).root.ratio, 0.5);
});

test("a nested split uses its own span, and an impossible span reports the minimum as unsatisfied", () => {
  let tiling = take(createTiling("pane-a", shop("overview")));
  tiling = take(splitPane(tiling, "pane-a", "row", "pane-b"));
  tiling = take(splitPane(tiling, "pane-a", "column", "pane-d"));
  const inner = resizeSplit(tiling, [0], 0.1, { width: 1000, height: 800 });
  assert.equal(inner.ok, true);
  assert.equal(inner.minSatisfied, true);
  assert.equal(inner.tiling.root.children[0].ratio, 240 / 800);
  assert.equal(inner.tiling.root.ratio, 0.5);

  const cramped = resizeSplit(tiling, [], 0.1, { width: 400, height: 800, minPane: 240 });
  assert.equal(cramped.ok, true);
  assert.equal(cramped.minSatisfied, false);
  assert.equal(cramped.tiling.root.ratio, 0.5);
  refuse(unchanged(tiling, () => resizeSplit(tiling, [], 0.4, { width: 0, height: 800 })), "invalid-size");
});

function framesOf(tiling, width, height, gap = 0) {
  return Object.fromEntries(measurePanes(tiling, width, height, gap).map((frame) => [frame.paneId, frame]));
}

function assertLeavesFit(frames, minPane) {
  for (const frame of Object.values(frames)) {
    assert.ok(frame.w >= minPane - 1e-6, `${frame.paneId} width ${frame.w}`);
    assert.ok(frame.h >= minPane - 1e-6, `${frame.paneId} height ${frame.h}`);
  }
}

function rowOfFour() {
  let tiling = take(createTiling("A", shop("overview")));
  tiling = take(splitPane(tiling, "A", "row", "B"));
  tiling = take(splitPane(tiling, "A", "row", "C"));
  tiling = take(splitPane(tiling, "B", "row", "D"));
  return tiling;
}

test("resize of a nested row protects both subtrees' leaves and keeps their ratios", () => {
  const tiling = rowOfFour();
  const fit = resizeSplit(tiling, [], 0.2, { width: 1200, height: 600 });
  assert.equal(fit.ok, true);
  assert.equal(fit.minSatisfied, true);
  assert.equal(fit.tiling.root.ratio, 480 / 1200);
  assert.equal(fit.tiling.root.children[0].ratio, 0.5);
  assert.equal(fit.tiling.root.children[1].ratio, 0.5);
  const frames = framesOf(fit.tiling, 1200, 600);
  assertLeavesFit(frames, 240);
  assert.ok(frames.A.w < 241 && frames.C.w < 241);

  const tight = resizeSplit(tiling, [], 0.2, { width: 800, height: 600 });
  assert.equal(tight.ok, true);
  assert.equal(tight.minSatisfied, false);
  assert.equal(tight.tiling.root.ratio, 0.5);
  assertLeavesFit(framesOf(tight.tiling, 800, 600), 240);
});

test("one pixel under the minimum keeps leaf size and a tiny width stays non-negative", () => {
  const tiling = rowOfFour();
  const gap = 8;
  const edge = resizeSplit(tiling, [], 0.2, { width: 984, height: 600, gap });
  assert.equal(edge.ok, true);
  assert.equal(edge.minSatisfied, true);
  const edgeFrames = framesOf(edge.tiling, 984, 600, gap);
  assert.ok(Math.abs(edgeFrames.A.w - 240) < 1e-6);
  assert.ok(Math.abs(edgeFrames.C.w - 240) < 1e-6);

  const under = resizeSplit(tiling, [], 0.2, { width: 983, height: 600, gap });
  assert.equal(under.ok, true);
  assert.equal(under.minSatisfied, false);
  const underFrames = framesOf(under.tiling, 983, 600, gap);
  assert.ok(Math.abs(underFrames.A.w - 240) < 1e-6);
  assert.ok(Math.abs(underFrames.C.w - 240) < 1e-6);
  assert.ok(underFrames.A.w > 93.5);

  const tiny = resizeSplit(tiling, [], 0.2, { width: 32, height: 600, gap });
  assert.equal(tiny.ok, true);
  assert.equal(tiny.minSatisfied, false);
  const tinyFrames = framesOf(tiny.tiling, 32, 600, gap);
  for (const frame of Object.values(tinyFrames)) {
    assert.ok(frame.w >= 240 - 1e-6, `${frame.paneId} width ${frame.w}`);
    assert.ok(frame.h > 0);
  }
});

test("a column stack uses height, and an uneven nested ratio stays the sum of its leaves", () => {
  let tiling = take(createTiling("A", shop("overview")));
  tiling = take(splitPane(tiling, "A", "column", "B"));
  tiling = take(splitPane(tiling, "A", "column", "C"));
  tiling = take(splitPane(tiling, "B", "column", "D"));
  const fit = resizeSplit(tiling, [], 0.2, { width: 600, height: 1200 });
  assert.equal(fit.ok, true);
  assert.equal(fit.minSatisfied, true);
  assert.equal(fit.tiling.root.ratio, 480 / 1200);
  assertLeavesFit(framesOf(fit.tiling, 600, 1200), 240);
  const tight = resizeSplit(tiling, [], 0.2, { width: 600, height: 800 });
  assert.equal(tight.minSatisfied, false);

  let uneven = take(createTiling("A", shop("overview")));
  uneven = take(splitPane(uneven, "A", "row", "B"));
  uneven = take(splitPane(uneven, "A", "row", "C"));
  uneven = take(resizeSplit(uneven, [0], 0.25, { width: 4000, height: 800 }));
  const root = resizeSplit(uneven, [], 0.1, { width: 4000, height: 800 });
  assert.equal(root.ok, true);
  assert.equal(root.minSatisfied, true);
  assert.equal(root.tiling.root.ratio, MIN_RATIO);
  assert.equal(root.tiling.root.children[0].ratio, 0.25);
  const frames = framesOf(root.tiling, 4000, 800);
  assertLeavesFit(frames, 240);
  assert.ok(Math.abs(frames.A.w - 240) < 1e-6);
});

test("mixed directions size each axis from the leaves, and a short cross-axis stays unsatisfied", () => {
  let tiling = take(createTiling("A", shop("overview")));
  tiling = take(splitPane(tiling, "A", "row", "B"));
  tiling = take(splitPane(tiling, "A", "column", "C"));
  tiling = take(splitPane(tiling, "B", "row", "D"));
  const wide = resizeSplit(tiling, [], 0.9, { width: 2000, height: 800 });
  assert.equal(wide.ok, true);
  assert.equal(wide.minSatisfied, true);
  assert.equal(wide.tiling.root.ratio, 1 - 480 / 2000);
  assertLeavesFit(framesOf(wide.tiling, 2000, 800), 240);

  const short = resizeSplit(tiling, [], 0.5, { width: 2000, height: 400 });
  assert.equal(short.ok, true);
  assert.equal(short.minSatisfied, false);
  assert.equal(short.tiling.root.ratio, 0.5);
});

test("a divider gap is removed before the ratio is applied", () => {
  const tiling = take(splitPane(take(createTiling("A", shop("overview"))), "A", "row", "B"));
  const fit = resizeSplit(tiling, [], 0.1, { width: 1000, height: 800, gap: 10 });
  assert.equal(fit.ok, true);
  assert.equal(fit.minSatisfied, true);
  assert.equal(fit.tiling.root.ratio, 240 / 990);
  const frames = framesOf(fit.tiling, 1000, 800, 10);
  assert.ok(Math.abs(frames.A.w - 240) < 1e-6);
  assert.ok(Math.abs(frames.B.x - (frames.A.w + 10)) < 1e-6);
  assert.ok(frames.B.w >= 240);

  const nested = rowOfFour();
  const withGap = resizeSplit(nested, [], 0.2, { width: 1200, height: 600, gap: 10 });
  assert.equal(withGap.minSatisfied, true);
  assert.equal(withGap.tiling.root.ratio, 490 / 1190);
  assertLeavesFit(framesOf(withGap.tiling, 1200, 600, 10), 240);

  const leftOuter = (1200 - 10) * 0.5;
  const inner = resizeSplit(nested, [0], 0.1, { width: 1200, height: 600, gap: 10 });
  assert.equal(inner.ok, true);
  assert.equal(inner.minSatisfied, true);
  assert.equal(inner.tiling.root.children[0].ratio, 240 / (leftOuter - 10));
  assert.equal(inner.tiling.root.ratio, 0.5);

  const blocked = resizeSplit(tiling, [], 0.5, { width: 480, height: 800, gap: 10 });
  assert.equal(blocked.minSatisfied, false);
  refuse(unchanged(tiling, () => resizeSplit(tiling, [], 0.5, { width: 1000, height: 800, gap: -1 })), "invalid-size");
});

test("six columns at 1440 stay inside the container", () => {
  let tiling = take(createTiling("c0", shop("overview")));
  for (let i = 1; i < 6; i++) tiling = take(splitPane(tiling, "c0", "row", "c" + i));
  const frames = framesOf(tiling, 1440, 900, 0);
  assert.equal(Object.keys(frames).length, 6);
  let right = 0;
  for (const frame of Object.values(frames)) {
    assert.ok(frame.w >= 240 - 1e-6, `${frame.paneId} width ${frame.w}`);
    assert.ok(frame.x >= -1e-6);
    right = Math.max(right, frame.x + frame.w);
  }
  assert.ok(right <= 1440 + 1e-6, `right edge ${right}`);
});

test("an uneven tree at 1440 does not grow past the sum of its leaves", () => {
  let tiling = take(createTiling("A", shop("overview")));
  tiling = take(splitPane(tiling, "A", "row", "B"));
  tiling = take(splitPane(tiling, "A", "row", "C"));
  tiling = take(resizeSplit(tiling, [0], 0.2, { width: 4000, height: 900 }));
  assert.equal(tiling.root.children[0].ratio, 0.2);
  const frames = framesOf(tiling, 1440, 900, 6);
  assertLeavesFit(frames, 240);
  let right = 0;
  for (const frame of Object.values(frames)) right = Math.max(right, frame.x + frame.w);
  const leaves = Object.keys(frames).length;
  const sum = leaves * 240 + (leaves - 1) * 6;
  assert.ok(right <= Math.max(1440, sum) + 1e-6, `right edge ${right}`);
  assert.ok(right < 1600, `right edge ${right}`);
});

test("measureLayout puts the divider in the gutter between pane frames", () => {
  const tiling = take(splitPane(take(createTiling("A", shop("overview"))), "A", "row", "B"));
  const layout = measureLayout(tiling, 1000, 800, 10);
  assert.equal(layout.dividers.length, 1);
  const divider = layout.dividers[0];
  assert.deepEqual(divider.path, []);
  assert.equal(divider.direction, "row");
  assert.equal(divider.x, 495);
  assert.equal(divider.w, 10);
  assert.equal(divider.h, 800);
  assert.equal(divider.span, 1000);
  assert.equal(divider.origin, 0);
  const panes = Object.fromEntries(layout.panes.map((frame) => [frame.paneId, frame]));
  assert.equal(panes.A.w, 495);
  assert.equal(panes.B.x, 505);
  assert.equal(panes.B.w, 495);
});

test("a tree saved before view kinds opens as Spatial and is written back without a kind", () => {
  const saved = saveTiling(take(createTiling("pane-a", shop("overview"))));
  assert.equal(Object.hasOwn(saved.root.view, "kind"), false);
  const loaded = take(loadTiling(saved));
  assert.equal(loaded.root.view.kind, "spatial");
  assert.equal(Object.hasOwn(saveTiling(loaded).root.view, "kind"), false);
});

test("setPaneKind changes only that pane and keeps its project and collection", () => {
  let tiling = take(splitPane(take(createTiling("pane-a", shop("overview"))), "pane-a", "row", "pane-b"));
  tiling = take(setPaneView(tiling, "pane-b", shop("investigate")));
  tiling = take(setPaneKind(tiling, "pane-a", "sequential"));
  assert.equal(tiling.root.children[0].view.kind, "sequential");
  assert.equal(tiling.root.children[0].view.projectId, "shop");
  assert.equal(tiling.root.children[0].view.canvasId, "overview");
  assert.equal(tiling.root.children[1].view.kind, "spatial");
  assert.equal(tiling.root.children[1].view.canvasId, "investigate");
  const saved = saveTiling(tiling);
  assert.equal(saved.root.children[0].view.kind, "sequential");
  assert.equal(Object.hasOwn(saved.root.children[1].view, "kind"), false);
  assert.equal(take(loadTiling(saved)).root.children[0].view.kind, "sequential");
  const broken = structuredClone(saved);
  broken.root.children[0].view.kind = "diff";
  const healed = take(loadTiling(broken));
  assert.equal(healed.root.children[0].view.kind, "spatial");
  assert.equal(healed.root.children[0].view.canvasId, "overview");
  refuse(unchanged(tiling, () => setPaneKind(tiling, "missing", "block")), "unknown-pane");
  refuse(unchanged(tiling, () => setPaneKind(tiling, "pane-a", "map")), "invalid");
});

test("a collection change keeps Sequential and Spatial, and a Block pane becomes Sequential", () => {
  assert.equal(collectionChangeKind("sequential"), "sequential");
  assert.equal(collectionChangeKind("spatial"), "spatial");
  assert.equal(collectionChangeKind("block"), "sequential");
});

test("setPaneView keeps the kind when the next collection does not name one", () => {
  let tiling = take(splitPane(take(createTiling("pane-a", shop("overview"))), "pane-a", "row", "pane-b"));
  tiling = take(setPaneKind(tiling, "pane-a", "sequential"));
  tiling = take(setPaneKind(tiling, "pane-b", "block"));
  const keptBlock = take(setPaneView(tiling, "pane-b", shop("other")));
  assert.equal(keptBlock.root.children[1].view.kind, "block");
  tiling = take(setPaneView(tiling, "pane-a", shop("other")));
  tiling = take(setPaneView(tiling, "pane-b", { projectId: "shop", canvasId: "other", kind: "sequential" }));
  assert.equal(tiling.root.children[0].view.kind, "sequential");
  assert.equal(tiling.root.children[0].view.canvasId, "other");
  assert.equal(tiling.root.children[0].view.projectId, "shop");
  assert.equal(tiling.root.children[1].view.kind, "sequential", "an explicit kind still changes a Block pane");
  assert.equal(tiling.root.children[1].view.canvasId, "other");
});

test("setPaneView keeps the pane id and leaves the other pane's canvas alone", () => {
  let tiling = take(splitPane(take(createTiling("pane-a", shop("overview"))), "pane-a", "row", "pane-b"));
  tiling = take(setPaneView(tiling, "pane-b", shop("investigate")));
  assert.equal(tiling.root.children[0].view.canvasId, "overview");
  assert.equal(tiling.root.children[1].paneId, "pane-b");
  assert.equal(tiling.root.children[1].view.canvasId, "investigate");
  assert.equal(tiling.root.ratio, 0.5);
  refuse(unchanged(tiling, () => setPaneView(tiling, "missing", shop("overview"))), "unknown-pane");
  refuse(unchanged(tiling, () => setPaneView(tiling, "pane-b", { projectId: "", canvasId: "overview" })), "invalid");
});

test("save and load round-trip the tree, ratios and focus, and drop temporary maximize", () => {
  let tiling = take(createTiling("pane-a", shop("overview")));
  tiling = take(splitPane(tiling, "pane-a", "row", "pane-b"));
  tiling = take(resizeSplit(tiling, [], 0.35));
  tiling = take(focusPane(tiling, "pane-b"));
  tiling = take(maximizePane(tiling, "pane-b"));
  const saved = saveTiling(tiling);
  assert.equal(saved.version, TILING_VERSION);
  assert.equal(Object.hasOwn(saved, "maximizedPaneId"), false);
  assert.equal(JSON.stringify(saved).includes("missing"), false);
  const loaded = take(loadTiling(saved));
  assert.equal(loaded.maximizedPaneId, null);
  assert.equal(loaded.focusedPaneId, "pane-b");
  assert.equal(loaded.root.ratio, 0.35);
  assert.deepEqual(saveTiling(loaded), saved);
  assert.deepEqual(saveTiling(take(loadTiling(structuredClone(saved)))), saved);
});

test("load rejects a broken document and does not mutate the caller's object", () => {
  const leaf = (paneId, canvasId = "overview") => ({
    kind: "leaf",
    paneId,
    view: { projectId: "shop", canvasId },
  });
  const valid = {
    version: 1,
    focusedPaneId: "pane-a",
    root: {
      kind: "split",
      direction: "row",
      ratio: 0.5,
      children: [leaf("pane-a"), leaf("pane-b", "investigate")],
    },
  };
  const cases = [
    null,
    [],
    { ...valid, version: 2 },
    { ...valid, extra: true },
    { ...valid, maximizedPaneId: "pane-a" },
    { ...valid, focusedPaneId: "pane-b-missing" },
    { ...valid, root: { ...valid.root, ratio: 0 } },
    { ...valid, root: { ...valid.root, ratio: 1 } },
    { ...valid, root: { ...valid.root, ratio: 0.14 } },
    { ...valid, root: { ...valid.root, ratio: Number.NaN } },
    { ...valid, root: { ...valid.root, direction: "grid" } },
    { ...valid, root: { ...valid.root, children: [leaf("pane-a")] } },
    { ...valid, root: { ...valid.root, children: [leaf("pane-a"), leaf("pane-b"), leaf("pane-c")] } },
    { ...valid, root: { ...valid.root, children: [leaf("pane-a"), leaf("pane-a")] } },
    { ...valid, root: { kind: "leaf", paneId: "", view: shop("overview") }, focusedPaneId: "" },
    { ...valid, root: { kind: "leaf", paneId: "pane-a", view: { projectId: "shop", canvasId: "overview", title: "x" } } },
  ];
  for (const doc of cases) {
    const before = structuredClone(doc);
    refuse(loadTiling(doc), "invalid");
    assert.deepEqual(doc, before);
  }

  const cyclic = { kind: "split", direction: "row", ratio: 0.5, children: [leaf("pane-a")] };
  cyclic.children.push(cyclic);
  refuse(loadTiling({ version: 1, focusedPaneId: "pane-a", root: cyclic }), "invalid");

  let deep = leaf("leaf");
  for (let i = 0; i < 40; i++) {
    deep = { kind: "split", direction: "row", ratio: 0.5, children: [leaf("d" + i), deep] };
  }
  assert.doesNotThrow(() => loadTiling({ version: 1, focusedPaneId: "leaf", root: deep }));
  refuse(loadTiling({ version: 1, focusedPaneId: "leaf", root: deep }), "invalid");
});

test("a missing canvas keeps the pane and is marked only on the loaded copy", () => {
  const doc = {
    version: 1,
    focusedPaneId: "pane-a",
    root: {
      kind: "split",
      direction: "column",
      ratio: 0.5,
      children: [
        { kind: "leaf", paneId: "pane-a", view: shop("overview") },
        { kind: "leaf", paneId: "pane-b", view: shop("retired") },
      ],
    },
  };
  const before = structuredClone(doc);
  const loaded = take(loadTiling(doc, [{ projectId: "shop", canvasId: "overview" }]));
  assert.deepEqual(doc, before);
  const leaves = leavesOf(loaded);
  assert.equal(leaves[0].missing, false);
  assert.equal(leaves[1].missing, true);
  assert.equal(leaves[1].paneId, "pane-b");
  const split = take(splitPane(loaded, "pane-b", "row", "pane-c"));
  assert.equal(leavesOf(split).find((leaf) => leaf.paneId === "pane-c")?.missing, true);
  assert.equal(leavesOf(split).find((leaf) => leaf.paneId === "pane-a")?.missing, false);
  assert.equal(Object.hasOwn(saveTiling(loaded).root.children[1], "missing"), false);
  assert.equal(leavesOf(take(loadTiling(doc))).every((leaf) => leaf.missing === false), true);
});

test("split stops at the depth loadTiling accepts, and that tree reloads", () => {
  let tiling = take(createTiling("n0", shop("overview")));
  for (let i = 1; i <= MAX_TREE_DEPTH; i++) tiling = take(splitPane(tiling, "n0", "row", "n" + i));
  assert.equal(leavesOf(tiling).length, MAX_TREE_DEPTH + 1);
  const loaded = take(loadTiling(saveTiling(tiling)));
  assert.equal(leavesOf(loaded).length, MAX_TREE_DEPTH + 1);
  assert.equal(loaded.focusedPaneId, tiling.focusedPaneId);
  refuse(unchanged(tiling, () => splitPane(tiling, "n0", "column", "overflow")), "too-deep");
});
