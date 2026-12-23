// Task 1.2: block content. A document (HTML with a local image), code and plain text; code and text share one
// reading mechanism (source and path, or inline content; whole file or ranges; an optional language).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadReview, normalize } from "../lib/describe.mjs";
import { resolveModel } from "../lib/source.mjs";
import { pageData } from "../lib/render.mjs";
import { loadProject } from "../lib/project.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EX = join(ROOT, "examples");
const content = () => { const r = loadReview(join(EX, "demo-content", "review.json")); assert.deepEqual(r.errors, []); assert.deepEqual(resolveModel(r.model).errors, []); return r.model; };
const byId = (m, id) => m.blocks.find(b => b.id === id);

test("text from a folder: whole file, shown as text, no revision; origin keeps source, path and 'all'", () => {
  const t = byId(content(), "T1");
  assert.equal(t.kind, "text");
  assert.equal(t.lang, "text");
  assert.equal(t.segments[0].lines.length, readFileSync(join(EX, "demo-content", "files", "test_discount.log"), "utf8").trimEnd().split("\n").length);
  assert.deepEqual({ type: t.origin.type, path: t.origin.path, lines: t.origin.lines }, { type: "dir", path: "test_discount.log", lines: "all" });
});

test("code from git keeps its confirmed revision and its ranges; a whole file is 'all'", () => {
  const m = content();
  assert.match(byId(m, "C1").origin.sha, /^[0-9a-f]{40}$/);
  assert.deepEqual(byId(m, "C1").origin.lines, [[20, 23]]);
  assert.equal(byId(m, "C2").origin.lines, "all");
});

test("inline content: kept literally, line by line", () => {
  const t = byId(content(), "T2");
  assert.equal(t.origin.type, "inline");
  assert.deepEqual(t.segments[0].lines.map(l => l.text), ['<div class="x">не розмітка</div>', "<b>теж текст</b> & ampersand", "    відступ зберігається"]);
});

test("the page: code and text are line blocks; a text block is marked, keeps its title and shows no revision", () => {
  const { data, errors } = pageData(content());
  assert.deepEqual(errors, []);
  const T1 = data.blocks.find(b => b.id === "T1"), C1 = data.blocks.find(b => b.id === "C1");
  assert.deepEqual({ kind: T1.kind, variant: T1.variant, title: T1.title, stamp: T1.stamp }, { kind: "code", variant: "text", title: "Журнал тесту", stamp: undefined });
  assert.equal(C1.variant, undefined);
  assert.equal(C1.stamp, "ab1c4f5");
  assert.match(data.blocks.find(b => b.id === "E1").html, /<img src="data:image\/svg\+xml;base64,/);
});

test("links may point at lines of a text block", () => {
  const m = content();
  assert.ok(m.links.some(l => l.from === "Q1" && l.block === "T1" && l.a === 10 && l.b === 11));
  assert.ok(m.links.some(l => l.from === "E1" && l.block === "T1" && l.a === 6));
});

const base = over => ({ format: "canvas-review/1", id: "c", authors: { a: "A" }, blocks: [{ id: "T1", kind: "text", content: "a\nb\nc" }], ...over });
const cases = [
  ["content with ranges past its end", { blocks: [{ id: "T1", kind: "text", content: "a\nb", lines: [[1, 5]] }] }, /blocks\[0\] \(T1\)\.lines\[0\]: 1–5 is past the end of the content, which has 2 lines/],
  ["content that is not a string", { blocks: [{ id: "T1", kind: "text", content: 5 }] }, /\.content: must be a string/],
  ["content and a source together", { sources: { main: { dir: "/tmp" } }, blocks: [{ id: "T1", kind: "text", content: "a", source: "main" }] }, /give either "content" \(inline\) or "source"/],
  ["text without path or content", { sources: { main: { dir: "/tmp" } }, blocks: [{ id: "T1", kind: "text" }] }, /a text block needs "path"/],
  ["a line link into a document block", { blocks: [{ id: "E1", kind: "explain", html: "x" }, { id: "Q1", kind: "comment", author: "a", html: "[[E1:2]]" }] }, /E1 is not a code block/],
];
for (const [name, over, re] of cases) test(`content error: ${name}`, () => {
  const errs = normalize(base(over), { baseDir: "/tmp" }).errors;
  assert.ok(errs.some(e => re.test(e)), `expected ${re}, got:\n  ${errs.join("\n  ")}`);
});

test("inline content with picked ranges", () => {
  const r = normalize(base({ blocks: [{ id: "T1", kind: "text", content: "a\nb\nc\nd", lines: [[2, 3]] }] }), { baseDir: "/tmp" });
  assert.deepEqual(r.model.blocks[0].segments, [{ start: 2, lines: [{ n: 2, text: "b", added: false }, { n: 3, text: "c", added: false }] }]);
});

test("a project block of text, linked across namespaces, resolves", () => {
  const r = loadProject(join(EX, "project-shop", "project.json"), { resolve: true });
  assert.deepEqual(r.errors, []);
  const L1 = r.model.blocks.find(b => b.gid === "L1");
  assert.equal(L1.kind, "text");
  assert.ok(r.model.links.some(l => l.from === "N1" && l.to === "L1" && l.a === 2));
  assert.ok(r.model.canvases.find(c => c.id === "investigate").placements.some(p => p.block === "L1"));
  assert.ok(!r.model.canvases.find(c => c.id === "overview").placements.some(p => p.block === "L1"));
});
