// The one range resolver (core/state/diff.ts resolveRange) over the visible rows of Code, Text and Diff, and the
// static checks that use it (source.mjs: refs, inline, focus, near; project.mjs: links across namespaces).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rowsOfLines, rowsOfDiff, indexRows, resolveRange, shownRuns } from "../state/dist/diff.js";
import { parseReference } from "../state/dist/address.js";
import { loadReview } from "../lib/describe.mjs";
import { resolveModel } from "../lib/source.mjs";
const DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "diff-pair");
const E = JSON.parse(readFileSync(join(DIR, "expected-models.json"), "utf8"));
const PAIR = JSON.parse(readFileSync(join(DIR, "pair.review.json"), "utf8"));
const ref = s => { const p = parseReference(s); assert.ok(p.ok, s); return p.ref; };

const D1 = indexRows("D1", "sides", rowsOfDiff(E.models.D1));
const C1 = indexRows("C1", "lines", rowsOfLines([{ lines: [{ n: 1, text: "a" }, { n: 2, text: "b", added: true }] }, { lines: [{ n: 5, text: "e" }, { n: 6, text: "f" }] }]));

test("a Diff side: base 121–122 skips the head lines added between them; a context row is one row for both sides", () => {
  assert.deepEqual(resolveRange(ref("D1:base:121-122"), D1), { ok: true, rows: ["b121", "b122.h124"] });
  assert.deepEqual(resolveRange(ref("D1:head:121-124"), D1), { ok: true, rows: ["h121", "h122", "h123", "b122.h124"] });
  assert.deepEqual(resolveRange(ref("D1:base:122"), D1), resolveRange(ref("D1:head:124"), D1));
  assert.notDeepEqual(resolveRange(ref("D1:base:121"), D1), resolveRange(ref("D1:head:121"), D1), "a replacement is two targets");
  assert.deepEqual(resolveRange(ref("D1:base:118-124"), D1).rows.length, 7);
});

test("a gap is never bridged and no neighbour stands in: every number of the range must be shown on its side", () => {
  assert.deepEqual(resolveRange(ref("D1:base:123-126"), D1), { ok: false, reason: "missing", missing: [125, 126] });
  assert.deepEqual(resolveRange(ref("D1:head:117"), D1), { ok: false, reason: "missing", missing: [117] });
  assert.deepEqual(resolveRange(ref("C1:2-5"), C1), { ok: false, reason: "missing", missing: [3, 4] });
  assert.deepEqual(resolveRange(ref("C1:5-6"), C1), { ok: true, rows: ["n5", "n6"] });
});

test("the kind of address must fit the block: a side for Diff, none for Code, no lines for explain", () => {
  assert.deepEqual(resolveRange(ref("D1:121"), D1), { ok: false, reason: "needs-side" });
  assert.deepEqual(resolveRange(ref("C1:base:1"), C1), { ok: false, reason: "unexpected-side" });
  assert.deepEqual(resolveRange(ref("E1:1"), indexRows("E1", "none", [])), { ok: false, reason: "no-lines" });
  assert.deepEqual(resolveRange(ref("D1"), D1), { ok: true, rows: [] });
});

test("visible rows: Code lines and Diff rows in one shape, with their addresses", () => {
  assert.deepEqual(rowsOfLines([{ lines: [{ n: 2, text: "b", added: true }] }]), [{ rowId: "n2", addresses: [{ side: null, n: 2 }], text: "b", change: "added" }]);
  const ctx = rowsOfDiff(E.models.D1).find(r => r.rowId === "b122.h124");
  assert.deepEqual(ctx.addresses, [{ side: "base", n: 122 }, { side: "head", n: 124 }]);
  assert.equal(shownRuns(rowsOfDiff(E.models.D1), "base"), "118–124");
  assert.equal(shownRuns(rowsOfDiff(E.models.D1), "head"), "118–126");
});

test("static checks: a Diff line that the block does not show is a build error naming what it shows", () => {
  const raw = html => ({ ...PAIR, blocks: [...PAIR.blocks.filter(b => b.id !== "Q1"), { id: "Q1", kind: "comment", author: "reviewer", html }], tours: [] });
  const errors = html => { const r = loadReview(raw(html), { baseDir: DIR }); assert.deepEqual(r.errors, []); return resolveModel(r.model).errors.join("\n"); };
  assert.equal(errors("<p>[[D1:base:121|x]] [[D1:head:126|y]] [[D2:base:118-124|z]]</p>"), "");
  assert.match(errors("<p>[[D1:base:130|x]]</p>"), /D1:base:130 — line 130 is not shown in D1 \(it shows base 118–124\)/);
  assert.match(errors("<p>[[D8:head:1-2|x]]</p>"), /D8:head:1-2 — lines 1–2 are not shown in D8 \(it shows head 25–30\)/);
  assert.match(errors("<p>[[D4:base:1|x]]</p>"), /D4:base:1 — line 1 is not shown in D4 \(it shows base no lines\)/);
});
