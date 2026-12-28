// The shared contract of the Diff block (core/state/diff.ts) and its reference fixture (core/test/fixtures/diff-pair):
// a synthetic Git pair with stable SHAs, the description with both inputs, and the expected normalized models written
// from the known file contents (not from git or a parser). Later commits test the normalizer against these models.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TOKEN_CLASSES, changeOf, rowIdOf, tokensFit } from "../state/dist/diff.js";
const DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "diff-pair");
const E = JSON.parse(readFileSync(join(DIR, "expected-models.json"), "utf8"));
const R = JSON.parse(readFileSync(join(DIR, "pair.review.json"), "utf8"));

test("the fixture repository has the stable SHAs the expected models name", () => {
  const rev = t => execFileSync("git", ["-C", join(DIR, "repo"), "rev-parse", t], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();
  assert.equal(rev("v-base"), E.base);
  assert.equal(rev("v-head"), E.head);
});

test("rowIdOf and changeOf: one rowId per row, context has both numbers", () => {
  assert.equal(rowIdOf(122, 124), "b122.h124");
  assert.equal(rowIdOf(121, null), "b121");
  assert.equal(rowIdOf(null, 121), "h121");
  assert.throws(() => rowIdOf(null, null));
  assert.equal(changeOf(1, 2), "context");
  assert.equal(changeOf(1, null), "del");
  assert.equal(changeOf(null, 1), "add");
});

test("every expected model is consistent: counts, numbering without gaps, rowIds, one row per address", () => {
  for (const [id, m] of Object.entries(E.models)) {
    const seen = new Set();
    let lastBase = 0, lastHead = 0;
    for (const h of m.hunks) {
      const bases = h.rows.filter(r => r.base !== null).map(r => r.base), heads = h.rows.filter(r => r.head !== null).map(r => r.head);
      assert.equal(bases.length, h.baseLines, `${id} base count`);
      assert.equal(heads.length, h.headLines, `${id} head count`);
      assert.deepEqual(bases, bases.map((_, i) => h.baseStart + i), `${id} base numbers run on from baseStart`);
      assert.deepEqual(heads, heads.map((_, i) => h.headStart + i), `${id} head numbers run on from headStart`);
      assert.ok(h.baseStart >= lastBase && h.headStart >= lastHead, `${id} hunks in order`);
      lastBase = h.baseStart + h.baseLines; lastHead = h.headStart + h.headLines;
      for (const r of h.rows) {
        assert.equal(r.rowId, rowIdOf(r.base, r.head));
        assert.equal(r.change, changeOf(r.base, r.head));
        for (const k of [r.base !== null && `b${r.base}`, r.head !== null && `h${r.head}`].filter(Boolean)) { assert.ok(!seen.has(k), `${id} ${k} once`); seen.add(k); }
      }
    }
    if (m.status === "add") assert.equal(m.base, null);
    if (m.status === "delete") assert.equal(m.head, null);
    if (m.status === "mode" || (m.status === "rename" && !m.hunks.length)) assert.equal(m.hunks.length, 0);
  }
});

test("the fixture says the same change twice: D1 from Git, D2 frozen, the same rows", () => {
  const d1 = R.blocks.find(b => b.id === "D1"), d2 = R.blocks.find(b => b.id === "D2");
  assert.equal(R.format, "canvas-review/1.1");
  assert.equal(d1.path, "svc/jobs.py");
  assert.deepEqual(d2.base, { path: "svc/jobs.py", sha: E.base });
  assert.deepEqual(d2.hunks.flatMap(h => h.rows), E.models.D1.hunks.flatMap(h => h.rows).map(({ base, head, text }) => ({ base, head, text })));
  const { origin: o1, ...m1 } = E.models.D1, { origin: o2, ...m2 } = E.models.D2;
  assert.deepEqual([o1, o2], ["git", "frozen"]);
  assert.deepEqual(m1, m2);
});

test("token contract: 15 allowed classes, the text is the truth", () => {
  assert.equal(TOKEN_CLASSES.length, 15);
  assert.equal(TOKEN_CLASSES[0], "");
  assert.ok(tokensFit([["kw", "def"], ["", " "], ["fn", "run"], ["", "():\r"]], "def run():\r"));
  assert.ok(tokensFit([], ""));
  assert.equal(tokensFit([["kw", "def"]], "def run"), false, "tokens must cover the whole text");
  assert.equal(tokensFit([["keyword", "def"]], "def"), false, "a class outside the allowlist");
  assert.equal(tokensFit([["kw", "<b>def</b>"]], "def"), false, "markup is not the text");
});
