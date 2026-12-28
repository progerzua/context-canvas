// The Git input of a Diff block (core/lib/diff-git.mjs + source.mjs): the reference pair read from git gives exactly
// the models written by hand from the files, the same as the frozen block of the same change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadReview } from "../lib/describe.mjs";
import { resolveModel } from "../lib/source.mjs";
import { readGitDiff, DIFF_ARGS } from "../lib/diff-git.mjs";
import { normalizeDiff } from "../state/dist/diff.js";
const DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "diff-pair");
const REPO = join(DIR, "repo");
const E = JSON.parse(readFileSync(join(DIR, "expected-models.json"), "utf8"));
const PAIR = JSON.parse(readFileSync(join(DIR, "review.json"), "utf8"));

const resolved = raw => {
  const r = loadReview(raw, { baseDir: DIR });
  assert.deepEqual(r.errors, []);
  return { model: r.model, errors: resolveModel(r.model).errors };
};
const read = (paths, context = 3) => readGitDiff({ repo: REPO, baseSha: E.base, headSha: E.head, paths, context });
const model = (paths, context, select) => { const r = read(paths, context); assert.equal(r.error, undefined); const n = normalizeDiff(r.pair, select); assert.deepEqual(n.problems, []); return n.model; };

test("the reference pair from git: every block equals its model written from the files; Git D1 equals frozen D2", () => {
  const { model: m, errors } = resolved(join(DIR, "review.json"));
  assert.deepEqual(errors, []);
  for (const b of m.blocks.filter(b => b.kind === "diff")) assert.deepEqual(b.diff, E.models[b.id], b.id);
  const d1 = m.blocks.find(b => b.id === "D1"), d2 = m.blocks.find(b => b.id === "D2");
  assert.deepEqual({ ...d1.diff, origin: null }, { ...d2.diff, origin: null });
  assert.equal(d1.origin.sha, E.head);
  assert.equal(d1.origin.baseSha, E.base);
});

test("-U0: the start Git writes for a side without lines comes back once (no double +1)", () => {
  const jobs = model({ base: "svc/jobs.py", head: "svc/jobs.py" }, 0);
  assert.deepEqual(jobs.hunks.map(h => [h.baseStart, h.baseLines, h.headStart, h.headLines]), [[121, 1, 121, 3]]);
  assert.deepEqual(jobs.hunks[0].rows.map(r => r.rowId), ["b121", "h121", "h122", "h123"]);
  const cancel = model({ base: "svc/cancel.py", head: "svc/cancel.py" }, 0);
  assert.deepEqual(cancel.hunks.map(h => [h.baseStart, h.baseLines, h.headStart, h.headLines]), [[1, 4, 0, 0]], "a deletion at the top: head 0, as Git writes it");
  const added = model({ base: "svc/new.py", head: "svc/new.py" }, 0);
  assert.deepEqual(added.hunks.map(h => [h.baseStart, h.baseLines, h.headStart, h.headLines]), [[0, 0, 1, 1]]);
});

test("context: 0 to many lines around each change; select still keeps whole hunks", () => {
  assert.deepEqual(model({ base: "svc/multi.py", head: "svc/multi.py" }, 1).hunks.map(h => h.baseStart), [1, 27]);
  assert.deepEqual(model({ base: "svc/multi.py", head: "svc/multi.py" }, 30).hunks.length, 1, "contexts that meet make one hunk");
  assert.deepEqual(model({ base: "svc/multi.py", head: "svc/multi.py" }, 1, [{ side: "base", from: 2, to: 2 }]).hunks.map(h => h.baseStart), [1]);
});

test("a rename git does not pair (nothing in common) is read as the two blobs: one pair, status rename", () => {
  const m = model({ base: "svc/old.py", head: "svc/new.py" }, 3);
  assert.equal(m.status, "rename");
  assert.deepEqual(m.hunks[0].rows.map(r => [r.rowId, r.text]), [["b1", "obsolete = True"], ["h1", "fresh = True"]]);
});

test("what git cannot show as lines is refused with the reason: binary, no change, missing paths", () => {
  assert.match(read({ base: "assets/logo.bin", head: "assets/logo.bin" }).error, /"assets\/logo\.bin" is a binary file/);
  assert.match(read({ base: "svc/none.py", head: "svc/none.py" }).error, /"svc\/none\.py" exists neither at base \(405246\d\) nor at head \(139ef48\)/);
  assert.match(read({ base: "svc/none.py", head: "svc/after_name.py" }).error, /"svc\/none\.py" does not exist at base/);
  assert.match(read({ base: "svc/before_name.py", head: "svc/none.py" }).error, /"svc\/none\.py" does not exist at head/);
  const same = readGitDiff({ repo: REPO, baseSha: E.head, headSha: E.head, paths: { base: "svc/jobs.py", head: "svc/jobs.py" }, context: 3 });
  assert.match(same.error, /has no change between base \(139ef48\) and head \(139ef48\): there is nothing to show/);
});

test("in a description, git problems are build errors at the block; select misses name the hunks", () => {
  const raw = (block, src = { repo: "repo", base: "v-base", head: "v-head" }) => ({ format: "canvas-review/1.1", id: "g", sources: { main: src }, blocks: [{ id: "D1", kind: "diff", ...block }] });
  assert.match(resolved(raw({ path: "assets/logo.bin" })).errors.join("\n"), /blocks\[0\] \(D1\): "assets\/logo\.bin" is a binary file/);
  assert.match(resolved(raw({ path: "svc/jobs.py", select: [{ side: "head", from: 1, to: 5 }] })).errors.join("\n"), /blocks\[0\] \(D1\)\.select\[0\]: head 1–5 is in no hunk \(the hunks show head 118–126\)/);
  assert.match(resolved(raw({ path: "svc/jobs.py" }, { repo: "repo", base: "v-base", head: "nope" })).errors.join("\n"), /"nope" is not a commit/);
});

test("the git call pins what a user's configuration could change, and names paths as arguments", () => {
  for (const a of ["--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "-M", "--diff-algorithm=myers", "--no-relative"]) assert.ok(DIFF_ARGS.includes(a), a);
  assert.deepEqual(DIFF_ARGS.slice(0, 4), ["--literal-pathspecs", "-c", "core.quotepath=false", "diff"]);
  // A path with a space and Unicode reaches git as one argument.
  assert.equal(model({ base: "docs/нотатки план.md", head: "docs/нотатки план.md" }, 3).base.path, "docs/нотатки план.md");
});
