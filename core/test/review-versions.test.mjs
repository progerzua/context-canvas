// canvas-review/1 and /1.1: the matrix of versions and features, and the exit codes of the build CLI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadReview, FORMAT, FORMAT_1_1, FORMATS } from "../lib/describe.mjs";
import { buildReview } from "../lib/build.mjs";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PAIR = JSON.parse(readFileSync(join(ROOT, "core/test/fixtures/diff-pair/pair.review.json"), "utf8"));
const E = JSON.parse(readFileSync(join(ROOT, "core/test/fixtures/diff-pair/expected-models.json"), "utf8"));
const D2 = PAIR.blocks.find(b => b.id === "D2");
const load = raw => loadReview(raw, { baseDir: ROOT });
const text = (format, more = {}) => ({ format, id: "v", blocks: [{ id: "T1", kind: "text", content: "one\ntwo\n", lines: "all" }, { id: "Q1", kind: "comment", author: "a", html: "<p>[[T1:2|two]]</p>" }], authors: { a: "A" }, ...more });
const frozen = (format, more = {}) => ({ format, id: "f", authors: { a: "A" }, blocks: [D2, { id: "Q1", kind: "comment", author: "a", html: "<p>[[D2:base:121|was]] [[D2:head:121|now]]</p>" }], ...more });

test("the versions this renderer reads", () => {
  assert.deepEqual(FORMATS, ["canvas-review/1", "canvas-review/1.1"]);
  assert.equal(FORMAT, "canvas-review/1");
  assert.equal(FORMAT_1_1, "canvas-review/1.1");
});

test("/1 works unchanged, and the same description as /1.1 gives the same page data", () => {
  const a = buildReview(text(FORMAT), { baseDir: ROOT }), b = buildReview(text(FORMAT_1_1), { baseDir: ROOT });
  assert.deepEqual(a.errors, []);
  assert.deepEqual(b.errors, []);
  assert.deepEqual(b.data, a.data);
  const demo = JSON.parse(readFileSync(join(ROOT, "examples/demo-a/review.json"), "utf8"));
  const one = loadReview(join(ROOT, "examples/demo-a/review.json"));
  const eleven = loadReview({ ...demo, format: FORMAT_1_1 }, { baseDir: join(ROOT, "examples/demo-a") });
  assert.deepEqual(one.errors, []);
  assert.deepEqual(eleven.errors, []);
  assert.deepEqual({ ...eleven.model, file: null }, { ...one.model, file: null });
});

test("/1.1 with a frozen Diff: the block carries the normalized model, both sides addressable", () => {
  const r = load(frozen(FORMAT_1_1));
  assert.deepEqual(r.errors, []);
  const d2 = r.model.blocks.find(b => b.id === "D2");
  assert.deepEqual(d2.diff, E.models.D2);
  assert.equal(d2.path, "svc/jobs.py");
  assert.equal(d2.lang, "py");
  assert.deepEqual(r.model.links.map(l => [l.block, l.side, l.a, l.b]), [["D2", "base", 121, 121], ["D2", "head", 121, 121]]);
});

test("Diff or a side in /1: a hint to move to 1.1, never silently ignored", () => {
  assert.match(load(frozen(FORMAT)).errors.join("\n"), /blocks\[0\] \(D2\): kind "diff" needs "format": "canvas-review\/1\.1"/);
  const side = text(FORMAT, { blocks: [{ id: "T1", kind: "text", content: "x\n", lines: "all" }, { id: "Q1", kind: "comment", author: "a", html: "<p>[[T1:base:1|x]]</p>" }] });
  assert.match(load(side).errors.join("\n"), /the side address "T1:base:1" needs "format": "canvas-review\/1\.1"/);
});

test("an unknown version: the versions this renderer reads", () => {
  for (const f of ["canvas-review/2", "canvas-review/1.2", undefined, 1]) {
    assert.match(load(text(f)).errors.join("\n"), /expected "canvas-review\/1" or "canvas-review\/1\.1" \(the versions this renderer reads\)/, String(f));
  }
});

test("an explicit lang beyond py, md and text: a 1.1 hint in /1, nothing narrowed, quiet in 1.1", () => {
  const withLang = (format, lang) => text(format, { blocks: [{ id: "T1", kind: "code", path: "a.js", content: "x\n", lines: "all", lang }] });
  const w1 = load(withLang(FORMAT, "js"));
  assert.deepEqual(w1.errors, []);
  assert.match(w1.warnings.join("\n"), /lang: "js" is beyond the languages of canvas-review\/1/);
  assert.equal(w1.model.blocks[0].lang, "js", "accepted as before");
  assert.equal(load(withLang(FORMAT, "py")).warnings.some(w => /lang/.test(w)), false);
  assert.equal(load(withLang(FORMAT_1_1, "js")).warnings.some(w => /lang/.test(w)), false);
});

test("a Diff line without its side is refused, with both forms in the message", () => {
  const r = load(frozen(FORMAT_1_1, { blocks: [D2, { id: "Q1", kind: "comment", author: "a", html: "<p>[[D2:121|?]]</p>" }] }));
  assert.match(r.errors.join("\n"), /D2 is a diff block with two numberings: name the side, "D2:base:121" or "D2:head:121"/);
  const tour = load(frozen(FORMAT_1_1, { tours: [{ id: "t", steps: [{ focus: ["D2:121"], caption: "x" }] }] }));
  assert.match(tour.errors.join("\n"), /tours\[0\] \(t\)\.steps\[0\]\.focus\[0\]: D2 is a diff block/);
});

test("frozen problems carry the block and the place; git specs are checked before git is read", () => {
  const broken = { ...D2, hunks: [{ ...D2.hunks[0], baseLines: 9 }] };
  assert.match(load(frozen(FORMAT_1_1, { blocks: [broken] })).errors.join("\n"), /blocks\[0\] \(D2\)\.hunks\[0\]: "baseLines" is 9, but the rows have 7 base lines/);
  const g = (block, sources = { main: { repo: ".", base: "v1", head: "v2" } }) => load({ format: FORMAT_1_1, id: "g", sources, blocks: [{ id: "D1", kind: "diff", ...block }] }).errors.join("\n");
  assert.match(g({ path: "a", paths: { base: "a", head: "b" } }), /names "path" .* or "paths": .*exactly one/);
  assert.match(g({}), /exactly one/);
  assert.match(g({ paths: { base: "a" } }), /paths: must be \{ "base": "<old path>", "head": "<new path>" \}/);
  assert.match(g({ path: "a", context: -1 }), /context: must be a whole number of lines ≥ 0/);
  assert.match(g({ path: "a", hunks: [] }), /give either "hunks" \(a frozen diff\) or "path"/);
  assert.match(g({ path: "a", base: { path: "a" } }), /"base" and "head" describe a frozen diff/);
  assert.match(g({ path: "a" }, { main: { dir: "." } }), /is a folder; a diff needs a git source/);
  assert.match(g({ path: "a" }, { main: { repo: ".", head: "v2" } }), /has no "base"; a diff compares base and head/);
  assert.deepEqual(g({ path: "a", context: 0 }), "", "context 0 is allowed");
  assert.match(load({ format: FORMAT_1_1, id: "x", blocks: [{ id: "D1", kind: "diff", base: null, hunks: [] }] }).errors.join("\n"), /a frozen diff needs "head"/);
});

test("the build CLI: 0 for a good description, 1 for problems (with the hint), 2 for a wrong call", () => {
  const dir = mkdtempSync(join(tmpdir(), "versions-"));
  const cli = (args) => spawnSync(process.execPath, [join(ROOT, "core/build.mjs"), ...args], { encoding: "utf8" });
  const write = (name, raw) => { const f = join(dir, name); writeFileSync(f, JSON.stringify(raw)); return f; };
  assert.equal(cli([write("one.json", text(FORMAT)), "--check"]).status, 0);
  assert.equal(cli([write("eleven.json", text(FORMAT_1_1)), "--check"]).status, 0);
  const diff1 = cli([write("diff1.json", frozen(FORMAT)), "--check"]);
  assert.equal(diff1.status, 1);
  assert.match(diff1.stderr, /kind "diff" needs "format": "canvas-review\/1\.1"/);
  const unknown = cli([write("two.json", text("canvas-review/2")), "--check"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /the versions this renderer reads/);
  assert.equal(cli([]).status, 2);
  assert.equal(cli([write("lang.json", text(FORMAT)), "--lang", "fr"]).status, 2);
  assert.equal(cli([join(dir, "missing.json")]).status, 2);
});
