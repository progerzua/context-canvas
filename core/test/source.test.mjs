// Task 2: code read at the reviewed commit, "added" marks from base..head, and every check
// that needs the code (lines shown, file exists, commit exists, caption length).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadReview, normalize } from "../lib/describe.mjs";
import { resolveModel, sentences } from "../lib/source.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const REPO = join(ROOT, "examples", "fixture", "repo");
const git = (repo, ...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" });

function build(over, baseDir = "/tmp") {
  const raw = {
    format: "canvas-review/1", id: "t2",
    sources: { main: { repo: REPO, base: "v1", head: "v2" } },
    authors: { a: "A" },
    blocks: [{ id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 13], [20, 23]] }],
    tours: [{ id: "t", steps: [{ focus: ["C1:8-9"], caption: "One. Two. Three." }] }],
    ...over,
  };
  const r = normalize(raw, { baseDir });
  if (r.errors.length) return { errors: r.errors };
  return { model: r.model, errors: resolveModel(r.model).errors };
}

test("text and line numbers match head; added marks match the diff base..head", () => {
  const { model, errors } = build({});
  assert.deepEqual(errors, []);
  const head = git(REPO, "show", "v2:shop/pricing.py").split("\n");
  const c1 = model.blocks[0];
  for (const s of c1.segments) for (const l of s.lines) assert.equal(l.text, head[l.n - 1], `line ${l.n}`);
  assert.deepEqual(c1.segments.map(s => [s.start, s.lines.at(-1).n]), [[8, 13], [20, 23]]);
  const added = c1.segments.flatMap(s => s.lines.filter(l => l.added).map(l => l.n));
  // From `git diff v1 v2 -- shop/pricing.py`: money() (8-9), line_total's body (13), the range check and new return (21-23).
  assert.deepEqual(added, [8, 9, 13, 21, 22, 23]);
  assert.equal(c1.origin.sha, git(REPO, "rev-parse", "v2").trim());
  assert.equal(c1.origin.baseSha, git(REPO, "rev-parse", "v1").trim());
});

test("the head commit is read, not the working tree (a clone checked out at v1 gives the same code)", () => {
  const clone = join(mkdtempSync(join(tmpdir(), "canvas-src-")), "repo");
  execFileSync("git", ["clone", "-q", REPO, clone]);
  git(clone, "checkout", "-q", "v1");
  writeFileSync(join(clone, "shop", "pricing.py"), "dirty\n");
  const a = build({}), b = build({ sources: { main: { repo: clone, base: "v1", head: "v2" } } });
  assert.deepEqual(b.errors, []);
  assert.deepEqual(b.model.blocks[0].segments, a.model.blocks[0].segments);
});

test("no base: no added marks", () => {
  const { model } = build({ sources: { main: { repo: REPO, head: "v2" } } });
  assert.ok(model.blocks[0].segments.every(s => s.lines.every(l => !l.added)));
});

test('lines "all" shows the whole file', () => {
  const { model, errors } = build({ blocks: [{ id: "C1", kind: "code", path: "shop/cart.py" }], tours: [] });
  assert.deepEqual(errors, []);
  assert.equal(model.blocks[0].segments[0].lines.length, git(REPO, "show", "v2:shop/cart.py").trimEnd().split("\n").length);
});

test("a plain folder source reads files with no marks", () => {
  const dir = mkdtempSync(join(tmpdir(), "canvas-dir-"));
  mkdirSync(join(dir, "t"));
  writeFileSync(join(dir, "t", "x.py"), "a = 1\nb = 2\n");
  const { model, errors } = build({ sources: { main: { dir } }, blocks: [{ id: "C1", kind: "code", path: "t/x.py", lines: [[1, 2]] }], tours: [] });
  assert.deepEqual(errors, []);
  assert.deepEqual(model.blocks[0].segments[0].lines, [{ n: 1, text: "a = 1", added: false }, { n: 2, text: "b = 2", added: false }]);
});

test("inline segments are taken as they are", () => {
  const seg = [{ start: 5, lines: [{ n: 5, text: "x", added: true }] }];
  const { model, errors } = build({ blocks: [{ id: "C1", kind: "code", path: "a.py", segments: seg }], tours: [{ id: "t", steps: [{ focus: ["C1:5"], caption: "x" }] }] });
  assert.deepEqual(errors, []);
  assert.deepEqual(model.blocks[0].segments, seg);
});

// Each broken case names its place in the description.
const cases = [
  ["head is not a commit", { sources: { main: { repo: REPO, base: "v1", head: "nope" } } }, /^sources\.main\.head: "nope" is not a commit/],
  ["base is not a commit", { sources: { main: { repo: REPO, base: "nope", head: "v2" } } }, /^sources\.main\.base: /],
  ["repository missing", { sources: { main: { repo: "/nonexistent/repo", head: "v2" } } }, /^sources\.main: repository not found/],
  ["file missing at the commit", { blocks: [{ id: "C1", kind: "code", path: "shop/none.py", lines: [[1, 2]] }], tours: [] }, /^blocks\[0\] \(C1\): "shop\/none.py" does not exist at v2/],
  ["range past the end of the file", { blocks: [{ id: "C1", kind: "code", path: "shop/pricing.py", lines: [[20, 99]] }], tours: [] }, /^blocks\[0\] \(C1\)\.lines\[0\]: 20–99 is past the end of shop\/pricing.py, which has 23 lines/],
  ["link to a line the block does not show", {
    blocks: [{ id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 13]] }, { id: "Q1", kind: "comment", author: "a", html: "<p>[[C1:20-21|x]]</p>" }], tours: [] },
    /^blocks\[1\] \(Q1\)\.html: C1:20-21 — lines 20–21 are not shown in C1 \(it shows 8–13\)/],
  ["link via refs to a missing line", {
    blocks: [{ id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 13]] }, { id: "Q1", kind: "comment", author: "a", html: "", refs: [["C1:14", "x"]] }], tours: [] },
    /^blocks\[1\] \(Q1\)\.refs\[0\]: C1:14 — line 14 is not shown/],
  ["tour step to a line the block does not show", { tours: [{ id: "t", steps: [{ focus: ["C1:15-16"], caption: "x" }] }] }, /^tours\[0\] \(t\)\.steps\[0\]\.focus\[0\]: C1:15-16/],
  // Review of task 2 by Architect: a range whose ends are shown but whose middle falls in a gap passed.
  ["ref range over a gap between segments", {
    blocks: [{ id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 9], [12, 13]] }, { id: "Q1", kind: "comment", author: "a", html: "", refs: [["C1:9-12", "x"]] }], tours: [] },
    /^blocks\[1\] \(Q1\)\.refs\[0\]: C1:9-12 — lines 10–11 are not shown in C1 \(it shows 8–9, 12–13\)/],
  ["inline ref range over a gap", {
    blocks: [{ id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 8], [12, 12]] }, { id: "Q1", kind: "comment", author: "a", html: "[[C1:8-12]]" }], tours: [] },
    /^blocks\[1\] \(Q1\)\.html: C1:8-12 — lines 9–11 are not shown/],
  ["tour range over a gap", { blocks: [{ id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 9], [12, 13]] }], tours: [{ id: "t", steps: [{ focus: ["C1:8-13"], caption: "x" }] }] },
    /^tours\[0\] \(t\)\.steps\[0\]\.focus\[0\]: C1:8-13 — lines 10–11 are not shown/],
  ["arrange near to a line the block does not show", { blocks: [{ id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 9]] }, { id: "Q1", kind: "comment", author: "a", html: "" }], tours: [], arrange: { columns: [["C1"]], near: { Q1: "C1:20" } } },
    /^arrange\.near\.Q1: C1:20 — line 20 is not shown in C1/],
  ["caption over three sentences", { tours: [{ id: "t", steps: [{ focus: ["C1"], caption: "One. Two. Three. Four." }] }] }, /^tours\[0\] \(t\)\.steps\[0\]\.caption: has 4 sentences/],
];
for (const [name, over, re] of cases) test(`error: ${name}`, () => {
  const { errors } = build(over);
  assert.ok(errors.some(e => re.test(e)), `expected ${re}, got:\n  ${errors.join("\n  ")}`);
});

test("a range inside one segment, or exactly covering adjacent segments, passes", () => {
  const ok = build({ blocks: [{ id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 9], [10, 13]] }, { id: "Q1", kind: "comment", author: "a", html: "[[C1:8-13]] [[C1:12]]" }], tours: [{ id: "t", steps: [{ focus: ["C1:9-10"], caption: "x" }] }] });
  assert.deepEqual(ok.errors, []);
});

test("sentences() counts like the prototype", () => {
  assert.equal(sentences("Одне речення."), 1);
  assert.equal(sentences("Перше. Друге? Третє!"), 3);
  assert.equal(sentences("Версія 1.5 вийшла. Друге."), 2);
});

test("both examples resolve with no errors", () => {
  for (const d of ["demo-a", "demo-b"]) {
    const r = loadReview(join(ROOT, "examples", d, "review.json"));
    assert.deepEqual(r.errors, []);
    assert.deepEqual(resolveModel(r.model).errors, [], d);
  }
});
