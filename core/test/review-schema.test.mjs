// Contract for standalone review authors. Ajv runs only in the test suite.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { FORMAT, loadReview } from "../lib/describe.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = file => JSON.parse(readFileSync(file, "utf8"));
const schema = read(join(root, "schemas/canvas-review-1.schema.json"));
const schema11 = read(join(root, "schemas/canvas-review-1.1.schema.json"));
const ajv = new Ajv2020({ strict: true });
const validate = ajv.compile(schema);
const validate11 = ajv.compile(schema11);
// The schema a description is checked against is chosen by its "format", never by "$schema".
const byFormat = { "canvas-review/1": validate, "canvas-review/1.1": validate11 };
const validFor = raw => { const v = byFormat[raw.format]; return Boolean(v && v(raw)); };
const valid = raw => assert.ok(validate(raw), ajv.errorsText(validate.errors));
const minimal = { format: FORMAT, id: "first", blocks: [{ kind: "text", id: "T1", content: "log" }] };

function* reviews(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, item.name);
    if (item.isDirectory() && !["out", "repo", "node_modules", ".git"].includes(item.name)) yield* reviews(file);
    if (item.isFile() && item.name === "review.json") yield file;
  }
}

test("every shipped review, including frozen Agent Hub, matches the offline schema and loader", () => {
  const files = [...reviews(join(root, "examples")), ...reviews(join(root, "core/test/fixtures"))];
  assert.ok(files.includes(join(root, "examples/agent-hub/review.json")));
  assert.ok(files.includes(join(root, "core/test/fixtures/diff-pair/review.json")), "the 1.1 reference pair is shipped too");
  for (const file of files) {
    const raw = read(file);
    const v = byFormat[raw.format];
    assert.ok(v, `${file}: a format this renderer reads`);
    assert.ok(v(raw), `${file}: ${ajv.errorsText(v.errors)}`);
    const loaded = loadReview(file);
    assert.deepEqual(loaded.errors, [], file);
    assert.equal(loaded.model.review.id, raw.id);
  }
});

test("$schema is an optional editor hint, never fetched, embedded or used to override format", () => {
  assert.equal(schema.properties.format.const, FORMAT);
  const expected = loadReview(minimal);
  for (const $schema of ["./missing.schema.json", "https://example.invalid/never-fetch"]) {
    const raw = { ...minimal, $schema };
    valid(raw);
    assert.deepEqual(loadReview(raw), expected);
  }
});

test("additional supported authoring forms pass both checks", () => {
  const raw = {
    ...minimal, $schema: "../schemas/canvas-review-1.schema.json",
    authors: { human: { color: { light: "#112233", dark: "#ABCDEF" }, legend: "Reviewer" } },
    groups: { entry: { title: "Entry", place: "column" } },
    sources: { logs: { dir: "." } },
    blocks: [
      { id: "C1", kind: "code", lang: "py", content: "a\nb\nc", lines: [[1, 2, "first"], { from: 3, anchor: { symbol: "last" } }] },
      { id: "T1", kind: "text", path: "test.log", source: "logs", lines: "all" },
      { id: "E1", kind: "explain", html: "[[C1:1]]", group: "entry", refs: ["T1"] },
      { id: "Q1", kind: "comment", author: "human", html: "", refs: [["C1:1-2", "question"]] },
    ],
    tours: [{ id: "start", steps: [{ focus: ["E1", ["C1", 1, 2]], caption: "Begin here." }] }],
    arrange: { rows: [["E1"]], columns: [["C1", "T1"]], near: { Q1: "C1:1" } },
    layout: { E1: { x: -20.5, y: 3 } },
  };
  valid(raw);
  assert.deepEqual(loadReview(raw).errors, []);
});

test("structural mistakes fail both checks", () => {
  const block = minimal.blocks[0];
  const cases = [
    { $schema: false }, { $schema: " " }, { $schema: "./v1.json", format: "canvas-review/2" },
    { id: "Wrong" }, { extra: 0 }, { blocks: [] }, { storageKey: "" },
    { sources: { main: { repo: "/repo" } } }, { sources: { main: { dir: ".", repo: "/repo" } } },
    { authors: { reviewer: { color: { light: "#aaaaaa" } } } },
    { groups: { g: { place: "middle" } } },
    { layout: { T1: { x: 0 } } }, { arrange: { rows: ["T1"] } },
    { tours: [{ id: "x", steps: [] }] },
    { tours: [{ id: "x", steps: [{ caption: " ", focus: ["T1"] }] }] },
    { tours: [{ id: "x", steps: [{ caption: "x", focus: [["T1", 1]] }] }] },
    ...[
      { ...block, id: "P2" }, { ...block, extra: 2 }, { ...block, width: 199 },
      { ...block, lines: [[0, 2]] }, { ...block, refs: ["T1:oops"] },
      { ...block, source: "main" }, { ...block, lines: [{ from: 1, anchor: "x" }] },
      { id: "Q1", kind: "comment", html: "Oops" },
      { id: "E1", kind: "explain", html: "x", file: "x.html" },
      { id: "E1", kind: "explain", file: "x.pdf" },
      { id: "C1", kind: "code", segments: [{ start: 1, lines: [{ n: 1, text: "", added: "yes" }] }] },
      { id: "C1", kind: "code", segments: [], lines: "all" },
    ].map(item => ({ blocks: [item] })),
  ];
  for (const fields of cases) {
    const raw = { ...minimal, ...fields };
    assert.equal(validate(raw), false, JSON.stringify(raw));
    assert.ok(loadReview(raw).errors.length, JSON.stringify(raw));
  }
});

test("the semantic validator still catches references and range errors after schema validation", () => {
  for (const changes of [{ refs: ["C9"] }, { lines: [[2, 1]] }, { lines: [[1, 9]] }]) {
    const raw = { ...minimal, blocks: [{ ...minimal.blocks[0], ...changes }] };
    valid(raw);
    assert.ok(loadReview(raw).errors.length);
  }
});

test("the authoring schema catches noncanonical input the v1 loader historically tolerated", () => {
  // Keep accepting existing descriptions in the CLI, but guide new authors to portable forms.
  for (const fields of [
    { blocks: [{ ...minimal.blocks[0], lines: [[1, 1, "label", "ignored"]] }] },
    { blocks: [{ ...minimal.blocks[0], lang: "custom" }] },
    { blocks: [{ ...minimal.blocks[0], title: 123 }] },
    { authors: { a: { color: "blue" } } },
    { sources: { logs: { dir: ".", head: "unused" } } },
    { layout: { T1: { x: 0, y: 0, ignored: true } } },
  ]) {
    const raw = { ...minimal, ...fields };
    assert.deepEqual(loadReview(raw).errors, []);
    assert.equal(validate(raw), false, JSON.stringify(raw));
  }
});

test("the 1 schema keeps its name, $id and contract; 1.1 is self-contained with its own $id", () => {
  assert.equal(schema.$id, "https://raw.githubusercontent.com/progerzua/context-canvas/main/schemas/canvas-review-1.schema.json");
  assert.equal(schema.properties.format.const, "canvas-review/1");
  assert.equal(schema11.$id, "https://raw.githubusercontent.com/progerzua/context-canvas/main/schemas/canvas-review-1.1.schema.json");
  assert.equal(schema11.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(schema11.properties.format.const, "canvas-review/1.1");
  const refs = JSON.stringify(schema11).match(/"\$ref":"[^"]*"/g);
  assert.ok(refs.every(r => r.startsWith('"$ref":"#/')), "no reference outside the file");
});

test("the version matrix through the schemas: each format by its own schema", () => {
  const frozen = { id: "D1", kind: "diff", base: { path: "a.py" }, head: { path: "a.py" }, hunks: [{ baseStart: 1, baseLines: 1, headStart: 1, headLines: 1, rows: [{ base: 1, head: null, text: "x" }, { base: null, head: 1, text: "y" }] }] };
  const git = { id: "D2", kind: "diff", source: "main", path: "a.py", context: 0, select: [{ side: "base", from: 1, to: 1 }] };
  const rename = { id: "D3", kind: "diff", paths: { base: "a.py", head: "b.py" } };
  const sides = { id: "Q1", kind: "comment", author: "a", html: "", refs: [["D1:base:1", "was"], "D1:head:1"] };
  const doc = (format, blocks, more = {}) => ({ format, id: "m", authors: { a: "A" }, sources: { main: { repo: ".", base: "v1", head: "v2" } }, blocks, ...more });
  // /1 as before; the same /1 description as /1.1
  assert.ok(validFor(minimal));
  assert.ok(validFor({ ...minimal, format: "canvas-review/1.1" }));
  // Diff and sides: 1.1 only
  assert.ok(validFor(doc("canvas-review/1.1", [frozen, git, rename, sides])), ajv.errorsText(validate11.errors));
  for (const blocks of [[frozen], [git], [rename], [{ id: "C1", kind: "text", content: "x" }, sides]]) assert.equal(validFor(doc("canvas-review/1", blocks)), false, JSON.stringify(blocks[0]));
  assert.ok(validFor(doc("canvas-review/1.1", [frozen], { tours: [{ id: "t", steps: [{ focus: ["D1:head:1"], caption: "x" }] }], arrange: { columns: [["D1"]], near: { D1: "D1:base:1" } } })));
  // one input form at a time
  for (const bad of [{ ...frozen, path: "a.py" }, { ...git, hunks: [] }, { ...git, paths: { base: "a", head: "b" } }, { ...frozen, base: undefined }, { ...rename, paths: { base: "a" } }, { ...git, context: -1 }, { ...git, select: [{ side: "left", from: 1, to: 1 }] }]) {
    assert.equal(validFor(doc("canvas-review/1.1", [JSON.parse(JSON.stringify(bad))])), false, JSON.stringify(bad));
  }
  assert.equal(validFor(doc("canvas-review/1.1", [{ ...frozen, hunks: [{ ...frozen.hunks[0], rows: [{ base: 1, head: null, text: "a\nb" }] }] }])), false, "a row is one line");
  // explicit languages beyond py, md and text: 1.1
  assert.ok(validFor({ ...minimal, format: "canvas-review/1.1", blocks: [{ kind: "code", id: "C1", content: "x", lang: "javascript" }] }));
  // an unknown version: neither schema
  assert.equal(validFor({ ...minimal, format: "canvas-review/2" }), false);
});
