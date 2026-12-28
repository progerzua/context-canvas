// node --test core/test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadReview, normalize, parseRef } from "../lib/describe.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EX = join(ROOT, "examples");
const BUILD = join(ROOT, "core", "build.mjs");

const minimal = over => ({
  format: "canvas-review/1", id: "t1",
  sources: { main: { repo: "/tmp/r", head: "abc" } },
  authors: { a: "A" },
  blocks: [
    { id: "C1", kind: "code", path: "x.py", lines: [[1, 5]] },
    { id: "Q1", kind: "comment", author: "a", html: "<p>[[C1:2-3|see]]</p>" },
  ],
  tours: [{ id: "t", steps: [{ focus: ["C1:1-2"], caption: "One." }] }],
  ...over,
});
const errorsOf = raw => normalize(raw, { baseDir: "/tmp" }).errors;

test("both example descriptions pass the one build entry, with different review ids", () => {
  const a = loadReview(join(EX, "demo-a", "review.json"));
  const b = loadReview(join(EX, "demo-b", "review.json"));
  assert.deepEqual(a.errors, []);
  assert.deepEqual(b.errors, []);
  assert.notEqual(a.model.review.id, b.model.review.id);
  assert.notEqual(a.model.review.storageKey, b.model.review.storageKey);
  for (const d of ["demo-a", "demo-b"]) execFileSync("node", [BUILD, join(EX, d), "--check"]);
});

test("group and tour names come from the data", () => {
  const { model } = loadReview(join(EX, "demo-b", "review.json"));
  assert.equal(model.groups.validation.title, "Перевірки");
  assert.equal(model.groups.validation.place, "left");
  assert.equal(model.groups.notes.title, "Нотатки");      // the short form "key": "title"
  assert.equal(model.tours[0].title, "Перевірки");
});

test("every range knows its origin: source, commit, path and lines; anchor is kept untouched", () => {
  const { model } = loadReview(join(EX, "demo-b", "review.json"));
  const c1 = model.blocks.find(b => b.id === "C1");
  assert.equal(c1.origin.type, "git");
  assert.equal(c1.origin.headRef, "v2");                 // as written in the description
  assert.equal(c1.origin.baseRef, "v1");
  assert.equal(c1.origin.sha, null);                      // not confirmed until git is read (source.mjs)
  assert.equal(model.sources.shop.headSha, null);
  assert.equal(c1.origin.path, "shop/cart.py");
  assert.match(c1.origin.repo, /examples\/fixture\/repo$/);
  assert.deepEqual(c1.ranges, [{ from: 9, to: 12, label: "add()", anchor: { symbol: "Cart.add" } }]);
});

test("links are collected from refs, inline html and body files", () => {
  const { model } = loadReview(join(EX, "demo-b", "review.json"));
  const s = model.links.map(l => `${l.from}->${l.block}${l.a ? `:${l.a}-${l.b}` : ""}${l.chip ? " chip" : ""}`).sort();
  assert.deepEqual(s, ["C1->C2:21-22", "E1->C1:9-12", "E1->C2:20-22", "E1->Q1 chip", "Q1->C2:21-21"]);
});

test("the default storage key is derived from the review id", () => {
  const { model } = loadReview(join(EX, "demo-a", "review.json"));
  assert.equal(model.review.storageKey, "canvas:shop-money");
});

test("parseRef", () => {
  assert.deepEqual(parseRef("C3"), { block: "C3" });
  assert.deepEqual(parseRef("C3:10"), { block: "C3", a: 10, b: 10 });
  assert.deepEqual(parseRef("C3:10-12"), { block: "C3", a: 10, b: 12 });
  assert.equal(parseRef("c3"), null);
  assert.equal(parseRef("C3:x"), null);
});

test("the minimal description is valid", () => assert.deepEqual(errorsOf(minimal()), []));

// Each broken description must name the place in the description.
const cases = [
  ["wrong format", { format: "x" }, /^format: /],
  ["bad review id", { id: "Bad Id" }, /^id: /],
  ["duplicate block id", { blocks: [{ id: "C1", kind: "code", path: "x", lines: [[1, 2]] }, { id: "C1", kind: "code", path: "y", lines: [[1, 2]] }] }, /blocks\[1\] \(C1\): duplicate id/],
  ["pin id", { blocks: [{ id: "P1", kind: "code", path: "x", lines: [[1, 2]] }] }, /pins/],
  ["unknown kind", { blocks: [{ id: "C1", kind: "video" }] }, /blocks\[0\] \(C1\): kind must be/],
  ["unknown field (typo)", { blocks: [{ id: "C1", kind: "code", path: "x", line: [[1, 2]] }] }, /unknown field "line"/],
  ["unknown author", { blocks: [{ id: "Q1", kind: "comment", author: "zz", html: "" }] }, /blocks\[0\] \(Q1\)\.author: "zz"/],
  ["undeclared group", { blocks: [{ id: "C1", kind: "code", path: "x", lines: [[1, 2]], group: "g" }] }, /\.group: "g" is not declared/],
  ["unknown source", { blocks: [{ id: "C1", kind: "code", source: "other", path: "x", lines: [[1, 2]] }] }, /\.source: "other"/],
  ["range backwards", { blocks: [{ id: "C1", kind: "code", path: "x", lines: [[5, 2]] }] }, /lines\[0\]: "to" must be/],
  ["ranges overlap", { blocks: [{ id: "C1", kind: "code", path: "x", lines: [[1, 5], [4, 8]] }] }, /lines\[1\]: overlaps/],
  ["anchor not an object", { blocks: [{ id: "C1", kind: "code", path: "x", lines: [{ from: 1, to: 2, anchor: "f" }] }] }, /anchor: must be an object/],
  ["ref to a missing block", { blocks: [{ id: "C1", kind: "code", path: "x", lines: [[1, 2]], refs: ["C9"] }] }, /blocks\[0\] \(C1\)\.refs\[0\]: points at missing block C9/],
  ["malformed inline ref", { blocks: [{ id: "C1", kind: "code", path: "x", lines: [[1, 2]] }, { id: "Q1", kind: "comment", author: "a", html: "[[C1-2]]" }] }, /blocks\[1\] \(Q1\)\.html: .*not a ref/],
  ["line range on a non-code block", { blocks: [{ id: "Q1", kind: "comment", author: "a", html: "", refs: ["Q1:3"] }] }, /Q1 is not a code block/],
  ["both html and file", { blocks: [{ id: "E1", kind: "explain", html: "x", file: "y.md" }] }, /exactly one of "html"/],
  ["tour to a missing block", { tours: [{ id: "t", steps: [{ focus: ["E9"], caption: "x" }] }] }, /tours\[0\] \(t\)\.steps\[0\]\.focus\[0\]: missing block E9/],
  ["tour step without caption", { tours: [{ id: "t", steps: [{ focus: ["C1"] }] }] }, /steps\[0\]\.caption: is required/],
  ["duplicate tour id", { tours: [{ id: "t", steps: [{ focus: ["C1"], caption: "a" }] }, { id: "t", steps: [{ focus: ["C1"], caption: "b" }] }] }, /tours\[1\] \(t\): duplicate tour id/],
  // Review of task 1 by Architect: a non-string dir crashed the loader; malformed snapshot segments passed.
  ["dir is not a string", { sources: { main: { dir: 42 } } }, /^sources\.main\.dir: must be a path to a folder \(got 42\)/],
  ["repo is not a string", { sources: { main: { repo: 42, head: "h" } } }, /^sources\.main\.repo: /],
  ["segment without start and with empty lines", { blocks: [{ id: "C1", kind: "code", path: "x", segments: [{ lines: [] }] }] }, /segments\[0\]\.start: must be a line number/],
  ["segment with empty lines", { blocks: [{ id: "C1", kind: "code", path: "x", segments: [{ start: 3, lines: [] }] }] }, /segments\[0\]\.lines: must be a non-empty array/],
  ["segment lines not running on from start", { blocks: [{ id: "C1", kind: "code", path: "x", segments: [{ start: 3, lines: [{ n: 3, text: "a" }, { n: 5, text: "b" }] }] }] }, /segments\[0\]\.lines\[1\]\.n: expected 4/],
  ["segments overlapping", { blocks: [{ id: "C1", kind: "code", path: "x", segments: [{ start: 3, lines: [{ n: 3, text: "a" }, { n: 4, text: "b" }] }, { start: 4, lines: [{ n: 4, text: "b" }] }] }] }, /segments\[1\]: starts at 4/],
  ["segment line text missing", { blocks: [{ id: "C1", kind: "code", path: "x", segments: [{ start: 1, lines: [{ n: 1 }] }] }] }, /lines\[0\]\.text: must be a string/],
  ["segment added not boolean", { blocks: [{ id: "C1", kind: "code", path: "x", segments: [{ start: 1, lines: [{ n: 1, text: "a", added: "yes" }] }] }] }, /lines\[0\]\.added: must be true or false/],
  // Links written as page markup are checked like [[…]] (found when building the legacy review data).
  ["data-ref to a missing block", { blocks: [{ id: "C1", kind: "code", path: "x", lines: [[1, 2]] }, { id: "Q1", kind: "comment", author: "a", html: '<span class="ref" data-ref="C9:1">x</span>' }] }, /blocks\[1\] \(Q1\)\.html: points at missing block C9/],
  ["malformed data-ref", { blocks: [{ id: "Q1", kind: "comment", author: "a", html: '<span data-ref="C1:x">x</span>' }] }, /data-ref="C1:x" is not a ref/],
  ["bid chip to a missing block", { blocks: [{ id: "Q1", kind: "comment", author: "a", html: '<i class="bid">E7</i>' }] }, /points at missing block E7/],
  // arrange
  ["arrange: a block in a row and in a column names both places", { arrange: { rows: [["Q1"]], columns: [["C1", "Q1"]] } }, /^arrange\.columns\[0\]\[1\]: Q1 is already placed at arrange\.rows\[0\]\[0\]/],
  ["arrange: a block twice in columns", { arrange: { columns: [["C1"], ["C1"]] } }, /^arrange\.columns\[1\]\[0\]: C1 is already placed at arrange\.columns\[0\]\[0\]/],
  ["arrange: near for a block already in a column", { arrange: { columns: [["C1", "Q1"]], near: { Q1: "C1:2" } } }, /^arrange\.near\.Q1: Q1 is already placed at arrange\.columns\[0\]\[1\]/],
  ["arrange: near target not in a column", { arrange: { rows: [["C1"]], near: { Q1: "C1:2" } } }, /^arrange\.near\.Q1: C1 is not in arrange\.columns/],
  ["arrange: near to a missing block", { arrange: { columns: [["C1"]], near: { Q1: "C9" } } }, /^arrange\.near\.Q1: points at missing block C9/],
  ["arrange: malformed near target", { arrange: { columns: [["C1"]], near: { Q1: "C1-2" } } }, /^arrange\.near\.Q1: "C1-2" is not/],
  // Review by Architect: a reversed near range was accepted.
  ["arrange: near range ends before it starts", { arrange: { columns: [["C1"]], near: { Q1: "C1:10-8" } } }, /^arrange\.near\.Q1: range C1:10-8 ends before it starts/],
  ["a side address in a 1 description", { blocks: [{ id: "C1", kind: "code", path: "x", lines: [[1, 2]] }, { id: "Q1", kind: "comment", author: "a", html: "<p>[[C1:base:2|x]]</p>" }] }, /the side address "C1:base:2" needs "format": "canvas-review\/1\.1"/],
  ["a side on a block with one numbering", { format: "canvas-review/1.1", blocks: [{ id: "C1", kind: "code", path: "x", lines: [[1, 2]] }, { id: "Q1", kind: "comment", author: "a", html: "<p>[[C1:base:2|x]]</p>" }] }, /C1 has one numbering, so "C1:base:2" names no side; write "C1:2"/],
  ["arrange: near to lines of a block without lines", { arrange: { columns: [["Q1"]], near: { C1: "Q1:2" } } }, /^arrange\.near\.C1: Q1 is not a code or text block, so it has no lines/],
  ["arrange: unknown block in a row", { arrange: { rows: [["Z9"]] } }, /^arrange\.rows\[0\]\[0\]: "Z9" is not a block/],
  ["arrange: unknown key", { arrange: { cols: [["C1"]] } }, /^arrange: unknown field "cols"/],
  ["two sources, none named", { sources: { a: { repo: "/r", head: "h" }, b: { repo: "/r", head: "h" } } }, /several sources are declared/],
];
for (const [name, over, re] of cases) test(`error: ${name}`, () => {
  const errs = errorsOf(minimal(over));
  assert.ok(errs.some(e => re.test(e)), `expected ${re}, got:\n  ${errs.join("\n  ")}`);
});

test("arrange is kept in the model with its sequences and near targets", () => {
  const r = normalize(minimal({ arrange: { rows: [["Q1"]], columns: [["C1"]], near: {} } }), { baseDir: "/tmp" });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.model.arrange, { rows: [["Q1"]], columns: [["C1"]], near: [] });
  const n = normalize(minimal({ arrange: { columns: [["C1"]], near: { Q1: "C1:2-3" } } }), { baseDir: "/tmp" }).model.arrange.near[0];
  assert.deepEqual({ id: n.id, block: n.block, a: n.a, b: n.b }, { id: "Q1", block: "C1", a: 2, b: 3 });
});

test("a non-string dir is an error, not a crash", () => {
  assert.doesNotThrow(() => errorsOf(minimal({ sources: { main: { dir: 42 } } })));
});

test("valid snapshot segments pass and get added=false when omitted", () => {
  const r = normalize(minimal({ blocks: [{ id: "C1", kind: "code", path: "x.py", segments: [{ start: 2, label: "l", lines: [{ n: 2, text: "a", added: true }, { n: 3, text: "b" }] }, { start: 9, lines: [{ n: 9, text: "c" }] }] }, { id: "Q1", kind: "comment", author: "a", html: "[[C1:3]]" }] }), { baseDir: "/tmp" });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.model.blocks[0].segments[0].lines[1], { n: 3, text: "b", added: false });
});

test("the build entry exits 1 and prints the place of the problem", () => {
  let out = "";
  try { execFileSync("node", [BUILD, "/dev/null/none.json"], { stdio: "pipe" }); } catch (e) { out = String(e.stderr); assert.equal(e.status, 2); }
  assert.match(out, /not found/);
});
