// The one normalizer of Diff blocks (core/state/diff.ts normalizeDiff), for frozen hunks and Git alike.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeDiff } from "../state/dist/diff.js";
const DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "diff-pair");
const E = JSON.parse(readFileSync(join(DIR, "expected-models.json"), "utf8"));
const R = JSON.parse(readFileSync(join(DIR, "pair.review.json"), "utf8"));

/** The model back as an input: sides as an author writes them, rows without rowId and change. */
const asInput = (m, origin = "frozen") => ({
  origin,
  base: m.base && { path: m.base.path, ...(m.base.sha ? { sha: m.base.sha } : {}), ...(m.base.mode ? { mode: m.base.mode } : {}), ...(m.base.noNewlineAtEnd ? { noNewlineAtEnd: true } : {}) },
  head: m.head && { path: m.head.path, ...(m.head.sha ? { sha: m.head.sha } : {}), ...(m.head.mode ? { mode: m.head.mode } : {}), ...(m.head.noNewlineAtEnd ? { noNewlineAtEnd: true } : {}) },
  hunks: m.hunks.map(h => ({ baseStart: h.baseStart, baseLines: h.baseLines, headStart: h.headStart, headLines: h.headLines, rows: h.rows.map(({ base, head, text }) => ({ base, head, text })) })),
});
const ok = (input, select) => { const r = normalizeDiff(input, select); assert.deepEqual(r.problems, []); return r.model; };
const bad = (input, select) => { const r = normalizeDiff(input, select); assert.equal(r.model, null); assert.ok(r.problems.length); return r.problems.map(x => `${x.where}: ${x.message}`).join("\n"); };

const jobs = E.models.D1;
const pair = (over = {}) => ({ ...asInput(jobs), ...over });
const hunk = (over = {}) => ({ ...asInput(jobs).hunks[0], ...over });

test("the frozen block of the fixture normalizes to the expected model", () => {
  const d2 = R.blocks.find(b => b.id === "D2");
  assert.deepEqual(ok({ origin: "frozen", base: d2.base, head: d2.head, hunks: d2.hunks }, d2.select), E.models.D2);
});

test("every expected model of the fixture comes back from its input: add, delete, rename, mode, EOF, CRLF, Unicode", () => {
  for (const [id, m] of Object.entries(E.models)) assert.deepEqual(ok(asInput(m, m.origin)), m, id);
});

test("statuses: add, delete, rename, mode, modify; nothing to show is a problem, not an empty block", () => {
  assert.equal(ok(asInput(E.models.D4)).status, "add");
  assert.equal(ok(asInput(E.models.D5)).status, "delete");
  assert.equal(ok(asInput(E.models.D9)).status, "rename");
  assert.equal(ok(asInput(E.models.D10)).status, "rename", "a pure rename: no hunks, a metadata mark");
  assert.equal(ok(asInput(E.models.D11)).status, "mode", "mode only: no hunks");
  assert.equal(ok({ origin: "frozen", base: null, head: { path: "empty.txt", mode: "100644" }, hunks: [] }).status, "add", "an empty new file");
  assert.match(bad(pair({ hunks: [] })), /no change to show/);
  assert.match(bad({ origin: "frozen", base: null, head: null, hunks: [] }), /needs a base side, a head side or both/);
});

test("Git's numbering of a side without lines: the line it follows, 0 at the start of a file (-U0 insert and delete)", () => {
  const insert = { origin: "frozen", base: { path: "x" }, head: { path: "x" }, hunks: [{ baseStart: 10, baseLines: 0, headStart: 11, headLines: 3, rows: [11, 12, 13].map(n => ({ base: null, head: n, text: `ins ${n}` })) }] };
  assert.deepEqual(ok(insert).hunks[0].rows.map(r => r.rowId), ["h11", "h12", "h13"]);
  const remove = { origin: "frozen", base: { path: "x" }, head: { path: "x" }, hunks: [{ baseStart: 10, baseLines: 3, headStart: 9, headLines: 0, rows: [10, 11, 12].map(n => ({ base: n, head: null, text: `del ${n}` })) }] };
  assert.deepEqual(ok(remove).hunks[0].rows.map(r => r.rowId), ["b10", "b11", "b12"]);
  assert.match(bad({ ...insert, hunks: [{ ...insert.hunks[0], headStart: 0 }] }), /"headStart" must be ≥ 1 when "headLines" is 3/);
});

test("broken hunks are refused with the place and the reason", () => {
  const rows = asInput(jobs).hunks[0].rows;
  const cases = [
    [pair({ hunks: [hunk({ baseLines: 8 })] }), /"baseLines" is 8, but the rows have 7 base lines/],
    [pair({ hunks: [hunk({ headLines: 8 })] }), /rows\[9\]\.head: is 126, but head runs on from 118 to 125/],
    [pair({ hunks: [hunk({ rows: rows.filter(r => r.base !== 120) })] }), /hunks\[0\]\.rows\[2\]\.base: is 121, but base runs on from 118 to 124: expected 120 here/],
    [pair({ hunks: [hunk({ rows: [rows[1], rows[0], ...rows.slice(2)] })] }), /expected 118 here/],
    [pair({ hunks: [hunk({ rows: [...rows.slice(0, 4), { base: null, head: null, text: "x" }, ...rows.slice(4)] })] }), /needs a base number, a head number or both/],
    [pair({ hunks: [hunk({ rows: rows.map((r, i) => (i === 0 ? { ...r, text: "a\nb" } : r)) })] }), /cannot contain a newline/],
    [pair({ hunks: [hunk({ rows: rows.map((r, i) => (i === 0 ? { ...r, base: 0, head: 0 } : r)) })] }), /must be a line number ≥ 1 or null/],
    [pair({ hunks: [hunk(), hunk()] }), /hunks\[1\]: starts before the previous hunk ends/],
    [pair({ hunks: [hunk({ rows: [] })] }), /must be a non-empty list of rows/],
    [pair({ hunks: [hunk({ extra: 1 })] }), /unknown field "extra"/],
    [pair({ base: null }), /base is null \(a new file\), so "baseStart" and "baseLines" must be 0/],
    [pair({ base: { path: "svc/jobs.py", sha: "abc" } }), /must be a full commit SHA/],
    [pair({ head: { path: "" } }), /head\.path: must be a non-empty path/],
    [pair({ head: { path: "x", mode: "755" } }), /must be a file mode/],
    [pair({ hunks: "none" }), /hunks: must be a list of hunks/],
  ];
  for (const [input, re] of cases) assert.match(bad(input), re);
});

test("select keeps whole hunks that meet a side's lines, each once, in order; no neighbour for a miss", () => {
  const multi = asInput({ ...E.models.D8, hunks: [
    { baseStart: 1, baseLines: 5, headStart: 1, headLines: 5, rows: [[1, 1], [2, null], [null, 2], [3, 3], [4, 4], [5, 5]].map(([b, h]) => ({ base: b, head: h, text: `r${b ?? h}`, rowId: "", change: "" })) },
    ...E.models.D8.hunks,
  ] });
  const ids = m => m.hunks.map(h => h.baseStart);
  assert.deepEqual(ids(ok(multi)), [1, 25]);
  assert.deepEqual(ids(ok(multi, [{ side: "head", from: 28, to: 28 }])), [25]);
  assert.deepEqual(ids(ok(multi, [{ side: "base", from: 2, to: 2 }])), [1]);
  assert.deepEqual(ids(ok(multi, [{ side: "base", from: 30, to: 30 }, { side: "base", from: 1, to: 1 }, { side: "head", from: 29, to: 29 }])), [1, 25], "each once, in order");
  assert.deepEqual(ids(ok(multi, [{ side: "base", from: 4, to: 26 }])), [1, 25], "one range meets both");
  assert.match(bad(multi, [{ side: "base", from: 10, to: 20 }]), /select\[0\]: base 10–20 is in no hunk \(the hunks show base 1–5, 25–30\)/);
  assert.match(bad(multi, [{ side: "head", from: 0, to: 1 }]), /with 1 ≤ from ≤ to/);
  assert.match(bad(multi, []), /must be a non-empty list/);
  assert.match(bad(asInput(E.models.D4), [{ side: "base", from: 1, to: 1 }]), /there is no base side \(a new file\)/);
  assert.match(bad(asInput(E.models.D11), [{ side: "head", from: 1, to: 1 }]), /no lines to select \(only its mode changed\)/);
  assert.match(bad(asInput(E.models.D10), [{ side: "head", from: 1, to: 1 }]), /a rename without changes/);
});

test("a zero-length side meets no selection: insert-only hunks are found by head, not by base", () => {
  const insert = { origin: "frozen", base: { path: "x" }, head: { path: "x" }, hunks: [{ baseStart: 10, baseLines: 0, headStart: 11, headLines: 1, rows: [{ base: null, head: 11, text: "n" }] }] };
  assert.match(bad(insert, [{ side: "base", from: 10, to: 11 }]), /is in no hunk \(the hunks show base none\)/);
  assert.equal(ok(insert, [{ side: "head", from: 11, to: 11 }]).hunks.length, 1);
});
