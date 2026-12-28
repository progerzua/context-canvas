// Golden parity of the page's arrows: the targets taken from PageData.links (targetsOf) are exactly the ones the
// legacy reading of the chips' data-ref (parseTargets) gives, in the same order, on every example and fixture page,
// and every chip of a built page has its link. Unusual writings of an address (fixtures/address-edge) are where the
// two differ on purpose: the target is keyed by the canonical address, and a spaced ref draws its arrow.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReview } from "../lib/build.mjs";
import { loadProject, projectPageData } from "../lib/project.mjs";
import { parseTargets } from "../frontend/dist/pure/highlight.js";
import { targetsFromLinks, targetsOf } from "../frontend/dist/pure/targets.js";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const REVIEWS = ["examples/agent-hub", "examples/demo-a", "examples/demo-b", "examples/demo-arrange", "examples/demo-content",
  "examples/links/ns", "examples/reading/ns", "core/test/fixtures/arrange-order", "core/test/fixtures/arrange-order-block",
  "core/test/fixtures/layout-wide", "core/test/fixtures/address-anchors"];
const PROJECTS = ["examples/project-shop", "examples/project-layout", "examples/project-content", "examples/links/projects/p",
  "examples/links/projects/q", "examples/reading/projects/p", "examples/reading/projects/q", "examples/agent-hub-workspace/agent-hub"];

const review = (dir) => {
  const r = buildReview(join(ROOT, dir, "review.json"));
  assert.deepEqual(r.errors, [], dir);
  return r.data;
};
const project = async (dir) => {
  const r = loadProject(join(ROOT, dir, "project.json"), { resolve: true });
  assert.deepEqual(r.errors, [], dir);
  const p = await projectPageData(r.model);
  assert.deepEqual(p.errors, [], dir);
  return p.data;
};

test("every example and fixture page: arrows from links equal the legacy chip reading, chip for chip", async () => {
  let arrows = 0;
  for (const [dir, data] of [...REVIEWS.map(d => [d, review(d)]), ...await Promise.all(PROJECTS.map(async d => [d, await project(d)]))]) {
    const legacy = parseTargets(data.blocks);
    const linked = targetsFromLinks(data.blocks, data.links);
    assert.deepEqual(linked.targets, legacy, dir);
    assert.equal(linked.unlinkedChips, 0, `${dir}: every chip of a built page has its link`);
    assert.equal(linked.chiplessLinks, 0, `${dir}: every link of these pages has a chip`);
    assert.deepEqual(targetsOf(data), legacy, dir);
    arrows += legacy.length;
  }
  assert.ok(arrows > 50, `the corpus draws arrows (${arrows})`);
});

test("edge writings: every written form of an address draws its arrow, keyed by the canonical address", () => {
  const data = review("core/test/fixtures/address-edge");
  const linked = targetsFromLinks(data.blocks, data.links);
  const rows = (ts, from) => ts.filter(t => t.from === from).map(t => [t.key, t.block, t.whole ? "whole" : `${t.a}-${t.b}`]);
  // Before (the chip's text was the key, a spaced ref drew nothing) → after (the address is the key).
  // ref stays the chip's text as written: each arrow starts from, and returns to, its own chip.
  const legacy = parseTargets(data.blocks);
  assert.deepEqual(legacy.filter(t => t.from === "Q1").map(t => t.ref), ["C1:2-3", "C1:04", "C2:1", "C1:5-5", "C2:4", "C1:1", "C1:7-7", "C1", "C2"]);
  assert.deepEqual(linked.targets.filter(t => t.from === "Q1").map(t => t.ref), ["C1:2-3", "C1:04", "C2:1", "C1:5-5", "C2:4", "C1:1", "C1:7-7", "C1", "C2"]);
  assert.deepEqual(rows(linked.targets, "Q1"), [
    ["C1:2-3", "C1", "2-3"], ["C1:4", "C1", "4-4"], ["C2:1", "C2", "1-1"], ["C1:5", "C1", "5-5"], ["C2:4", "C2", "4-4"],
    ["C1:1", "C1", "1-1"], ["C1:7", "C1", "7-7"], ["C1", "C1", "whole"], ["C2", "C2", "whole"],
  ]);
  assert.deepEqual(legacy.filter(t => t.from === "C1").map(t => t.ref), ["C2:3-3"]);
  assert.deepEqual(linked.targets.filter(t => t.from === "C1").map(t => t.ref), [" C2:2", "C2:3-3"]);
  assert.deepEqual(rows(linked.targets, "C1"), [["C2:2", "C2", "2-2"], ["C2:3", "C2", "3-3"]], "the spaced ref \" C2:2\" now draws its arrow");
  // E1 (Markdown): an escaped data-ref in a code example is still no chip and draws nothing; the [[…]] there is a chip.
  assert.deepEqual(rows(linked.targets, "E1").map(r => r[0]), ["C1:1-2", "C1:4"]);
  assert.equal(linked.unlinkedChips, 0);
  assert.equal(linked.chiplessLinks, 2, "the markup in the code example and in inline code");
  // The addresses themselves are the same as before, only keyed canonically, plus the one arrow that was missing.
  const addr = t => `${t.from}>${t.block}:${t.whole ? "" : `${t.a}-${t.b}`}`;
  assert.deepEqual(linked.targets.map(addr).filter(a => a !== "C1>C2:2-2"), legacy.map(addr));
});

// The legacy reading as it was at 3ff88c7 (core/frontend/pure/highlight.ts), kept here as the oracle of the fallback.
function legacyOracle(blocks) {
  const LINE = /data-ref="(((?:[a-z][a-z0-9_-]*\/)?[A-Z]\d+):(\d+)(?:-(\d+))?)"/g, WHOLE = /data-ref="((?:[a-z][a-z0-9_-]*\/)?[A-Z]\d+)"/g;
  const out = [];
  for (const b of blocks) {
    if (!b.html) continue;
    const author = typeof b.author === "string" ? b.author : b.kind === "code" ? "code" : "explain";
    for (const m of b.html.matchAll(LINE)) out.push({ from: b.id, author, ref: m[1], block: m[2], a: +m[3], b: +(m[4] || m[3]) });
    for (const m of b.html.matchAll(WHOLE)) out.push({ from: b.id, author, ref: m[1], block: m[1], whole: true });
  }
  return out;
}

test("the legacy reading (no links) is the one of 3ff88c7 on every page, the edge writings included", async () => {
  const pages = [...[...REVIEWS, "core/test/fixtures/address-edge"].map(review), ...await Promise.all(PROJECTS.map(project))];
  const noKey = ts => ts.map(({ key, ...t }) => t);
  for (const data of pages) assert.deepEqual(noKey(parseTargets(data.blocks)), legacyOracle(data.blocks), data.review.id);
  const odd = [{ id: "Q1", kind: "comment", author: "r", html: '<b data-ref="C1:9-3"></b><b data-ref=" C1"></b><b data-ref="ns/C2:01"></b><b data-ref="C3"></b><b data-ref="c4"></b>' }];
  assert.deepEqual(noKey(parseTargets(odd)), legacyOracle(odd));
});

test("page data without links (older pages) reads the arrows from the chips", () => {
  const data = review("examples/demo-b");
  const { links, ...old } = data;
  assert.ok(links.length > 0);
  assert.deepEqual(targetsOf(old), parseTargets(data.blocks));
  assert.deepEqual(targetsOf({ ...old, links: null }), parseTargets(data.blocks));
});

test("with links, the links decide: a chip no link names draws nothing, and is counted", () => {
  const blocks = [{ id: "Q1", kind: "comment", author: "r", html: '<span class="ref" data-ref="C1:2">x</span><span class="ref" data-ref="C2">y</span>' }];
  const links = [{ from: "Q1", to: "C1", a: 3, b: 3, label: "", origin: "inline" }, { from: "Q1", to: "C2", label: "", origin: "inline" }];
  const r = targetsFromLinks(blocks, links);
  assert.deepEqual(r.targets, [{ from: "Q1", author: "r", ref: "C2", key: "C2", block: "C2", whole: true }]);
  assert.equal(r.unlinkedChips, 1, "C1:2 has a chip but no link");
  assert.equal(r.chiplessLinks, 1, "C1:3 has a link but no chip");
  // An empty links list is page data with links, all of them gone: no arrows, not the legacy reading of the chips.
  assert.deepEqual(targetsOf({ blocks, links: [] }), []);
  assert.equal(parseTargets(blocks).length, 2);
});
