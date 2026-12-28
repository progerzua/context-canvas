// A Git Diff block shows exactly the pair it names (core/lib/diff-git.mjs): what git reports for the paths decides,
// before any hunk is used, and a change of another file is never shown under the path asked for. A small synthetic
// repository is made for these cases in a temporary folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readGitDiff } from "../lib/diff-git.mjs";

const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid",
  GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
export function pairRepo() {
  const repo = mkdtempSync(join(tmpdir(), "pair-repo-"));
  const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", env: ENV }).trim();
  const put = files => { for (const [p, text] of Object.entries(files)) writeFileSync(join(repo, p), text); };
  git("init", "-q", "-b", "main");
  put({
    "a.py": "A old\n", "b.py": "B retained\n",
    "item[1].py": "unchanged literal\n", "item1.py": "before\n",
    "q?.py": "q\n", "qa.py": "qa\n", "st*r.py": "s\n", "stXr.py": "sx\n", "sp ace.py": "x\n",
    "old_name.py": "one\ntwo\nthree\nfour\nfive\nsix\n", "far_old.py": "alpha\nbeta\ngamma\n", "kept.py": "k1\nk2\nk3\n",
  });
  mkdirSync(join(repo, "nested")); put({ "nested/a": "old\n", "gone.py": "g\n" });
  git("add", "-A"); git("commit", "-q", "-m", "base");
  const baseSha = git("rev-parse", "HEAD");
  put({ "a.py": "A new\n", "item1.py": "after\n", "qa.py": "qa2\n", "stXr.py": "sx2\n", "sp ace.py": "y\n", "kept_copy.py": "k1\nk2\nk3\n" });
  git("mv", "old_name.py", "new_name.py"); put({ "new_name.py": "one\ntwo\nTHREE\nfour\nfive\nsix\n" });
  git("rm", "-q", "far_old.py"); put({ "far_new.py": "one\ntwo\nthree\nfour\n" });
  put({ "nested/a": "new\n" }); git("rm", "-q", "gone.py"); mkdirSync(join(repo, "gone.py")); put({ "gone.py/inner": "i\n" });
  git("add", "-A"); git("commit", "-q", "-m", "head");
  return { repo, baseSha, headSha: git("rev-parse", "HEAD"), done: () => rmSync(repo, { recursive: true, force: true }) };
}
const R = pairRepo();
test.after(() => R.done());
const read = (paths, context = 3) => readGitDiff({ repo: R.repo, baseSha: R.baseSha, headSha: R.headSha, paths, context });
const texts = pair => pair.hunks.flatMap(h => h.rows.map(r => `${r.base ?? "-"}:${r.head ?? "-"} ${r.text}`));

test("paths that are not a rename are refused: a change of a.py is never shown under b.py", () => {
  const r = read({ base: "a.py", head: "b.py" });
  assert.equal(r.pair, undefined);
  assert.match(r.error, /^"a\.py" → "b\.py" is not a rename between base \(\w{7}\) and head \(\w{7}\): "a\.py" is still there at head, and "b\.py" was already there at base$/);
});

test("a copy is not a rename: the old path is still there at head", () => {
  const r = read({ base: "kept.py", head: "kept_copy.py" });
  assert.equal(r.pair, undefined);
  assert.match(r.error, /is not a rename .*: "kept\.py" is still there at head$/);
});

test("a real rename with changes, as git pairs it, keeps its pair and rows", () => {
  const r = read({ base: "old_name.py", head: "new_name.py" });
  assert.equal(r.error, undefined);
  assert.equal(r.pair.base.path, "old_name.py");
  assert.equal(r.pair.head.path, "new_name.py");
  assert.deepEqual(texts(r.pair).filter(t => /three|THREE/i.test(t)), ["3:- three", "-:3 THREE"]);
});

test("a rename git does not pair (nothing in common) is read as the two named versions", () => {
  const r = read({ base: "far_old.py", head: "far_new.py" });
  assert.equal(r.error, undefined);
  assert.deepEqual(texts(r.pair), ["1:- alpha", "2:- beta", "3:- gamma", "-:1 one", "-:2 two", "-:3 three", "-:4 four"]);
});

test("one path: its own change, and an unchanged path has nothing to show", () => {
  assert.deepEqual(texts(read({ base: "a.py", head: "a.py" }).pair), ["1:- A old", "-:1 A new"]);
  assert.match(read({ base: "b.py", head: "b.py" }).error, /^"b\.py" has no change between base/);
});

test("a path is the path itself, never a pattern: [ ] * ? and spaces", () => {
  // item[1].py is unchanged; as a pattern it would match item1.py, which changed. Likewise q?.py / qa.py, st*r.py / stXr.py.
  for (const p of ["item[1].py", "q?.py", "st*r.py"]) {
    const r = read({ base: p, head: p });
    assert.equal(r.pair, undefined, p);
    assert.match(r.error, new RegExp(`^"${p.replace(/[[\]*?.]/g, "\\$&")}" has no change between base`), p);
  }
  assert.deepEqual(texts(read({ base: "sp ace.py", head: "sp ace.py" }).pair), ["1:- x", "-:1 y"]);
  assert.deepEqual(texts(read({ base: "item1.py", head: "item1.py" }).pair), ["1:- before", "-:1 after"]);
});

test("Code added marks: a code block at item[1].py gets none of item1.py's added lines", async () => {
  const { buildReview } = await import("../lib/build.mjs");
  const review = { format: "canvas-review/1.1", id: "lit", sources: { main: { repo: R.repo, base: R.baseSha, head: R.headSha } },
    blocks: [{ id: "C1", kind: "code", path: "item[1].py", lines: "all" }, { id: "C2", kind: "code", path: "item1.py", lines: "all" }, { id: "C3", kind: "code", path: "q?.py", lines: "all" }] };
  const r = buildReview(review, { baseDir: R.repo });
  assert.deepEqual(r.errors, []);
  const added = id => r.data.blocks.find(b => b.id === id).segments.flatMap(s => s.lines).filter(l => l.added).map(l => l.n);
  assert.deepEqual(added("C1"), [], "item[1].py did not change");
  assert.deepEqual(added("C3"), [], "q?.py did not change");
  assert.deepEqual(added("C2"), [1], "item1.py did");
});

test("a folder is not a file: as path, as either side of paths, and when a file became a folder", () => {
  const folder = /^"nested" is a folder at (base|head) \(\w{7}\), not a file: a diff shows one file$/;
  for (const paths of [{ base: "nested", head: "nested" }, { base: "nested", head: "far_new.py" }, { base: "far_old.py", head: "nested" }]) {
    const r = read(paths);
    assert.equal(r.pair, undefined, JSON.stringify(paths));
    assert.match(r.error, folder, JSON.stringify(paths));
  }
  // gone.py is a file at base and a folder at head.
  const r = read({ base: "gone.py", head: "gone.py" });
  assert.equal(r.pair, undefined);
  assert.match(r.error, /^"gone\.py" is a folder at head \(\w{7}\), not a file/);
});

test("a code block at a folder is refused, never shown as git's listing of it", async () => {
  const { buildReview } = await import("../lib/build.mjs");
  const at = (blocks, sources = { main: { repo: R.repo, base: R.baseSha, head: R.headSha } }) =>
    buildReview({ format: "canvas-review/1.1", id: "folder", sources, blocks }, { baseDir: R.repo });
  const r = at([{ id: "C1", kind: "code", path: "nested", lines: "all" }]);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /^blocks\[0\] \(C1\): "nested" is a folder at \w+ \(\w{7}\), not a file: a code block shows one file$/);
  // A file of that folder still reads; so does a folder source, which refuses a folder in the same words.
  assert.deepEqual(at([{ id: "C1", kind: "code", path: "nested/a", lines: "all" }]).errors, []);
  const d = at([{ id: "C1", kind: "code", path: "nested", lines: "all" }], { main: { dir: R.repo } });
  assert.match(d.errors[0], /"nested" is a folder in .*, not a file: a code block shows one file$/);
});
