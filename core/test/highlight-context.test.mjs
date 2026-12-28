// A Diff context row is coloured as head sees it (core/lib/highlight-node.mjs tokenizeDiffHunk): base colours only
// the rows it removed, so a state of base (a comment opened by a removed line) never reaches a shared row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tokenizeDiffHunk } from "../lib/highlight-node.mjs";

const row = (base, head, text) => ({ rowId: base !== null && head !== null ? `b${base}.h${head}` : base !== null ? `b${base}` : `h${head}`, base, head, text, change: base !== null && head !== null ? "context" : base !== null ? "del" : "add" });
const classes = r => (r.tokens ?? [["", r.text]]).map(([c]) => c).filter(Boolean);

test("a removed unclosed comment colours its own row, not the context after it", () => {
  const rows = tokenizeDiffHunk({ baseStart: 1, baseLines: 3, headStart: 1, headLines: 2, rows: [
    row(1, 1, "function f() {"),
    row(2, null, "  /* an old comment that the change removed"),
    row(3, 2, "  total = count"),
  ] }, "javascript");
  assert.deepEqual(classes(rows[1]), ["com"], "the removed row is a comment on base");
  assert.deepEqual(classes(rows[2]), [], "head reads the context row as plain code, not as a comment");
  assert.equal(rows[2].tokens, undefined);
});

test("the same holds the other way: an added unclosed comment colours the context after it as head sees it", () => {
  const rows = tokenizeDiffHunk({ baseStart: 1, baseLines: 2, headStart: 1, headLines: 3, rows: [
    row(1, 1, "function f() {"),
    row(null, 2, "  /* a new comment left open"),
    row(2, 3, "  total = count"),
  ] }, "javascript");
  assert.deepEqual(classes(rows[2]), ["com"], "on head the context row is inside the new comment");
});

test("an ordinary context row takes its colours from head", () => {
  const rows = tokenizeDiffHunk({ baseStart: 1, baseLines: 2, headStart: 1, headLines: 2, rows: [
    row(1, null, "x = 1"),
    row(null, 1, "x = 2"),
    row(2, 2, "return x"),
  ] }, "python");
  assert.deepEqual(classes(rows[2]), ["kw"]);
  assert.deepEqual(classes(rows[0]), ["num"]);
  assert.deepEqual(classes(rows[1]), ["num"]);
});
