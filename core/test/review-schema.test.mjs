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
const ajv = new Ajv2020({ strict: true });
const validate = ajv.compile(schema);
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
  for (const file of files) {
    const raw = read(file);
    valid(raw);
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
