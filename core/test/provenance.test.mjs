// The origin reader of GET /api/collection (core/persist/node.mjs createProvenanceReader): git rev-parse only,
// asked again only when a ref's files or a description changed; a ref that cannot be told without git asks git
// every time; a head that does not resolve is an error entry, never a guess.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProvenanceReader, refsSignature } from "../persist/node.mjs";

function setup(t) {
  const base = mkdtempSync(join(tmpdir(), "canvas-prov-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const repo = join(base, "repo");
  mkdirSync(repo);
  const env = { ...process.env, GIT_AUTHOR_NAME: "F", GIT_AUTHOR_EMAIL: "f@example.invalid", GIT_COMMITTER_NAME: "F", GIT_COMMITTER_EMAIL: "f@example.invalid" };
  const git = (...a) => execFileSync("git", ["-C", repo, "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...a], { env, encoding: "utf8" }).trim();
  git("init", "-q");
  writeFileSync(join(repo, "a.py"), "one\n");
  git("add", "-A"); git("commit", "-q", "-m", "one"); git("tag", "v1");
  const file = join(base, "project.json");
  const write = (head, extra = {}) => writeFileSync(file, JSON.stringify({
    format: "canvas-project/1", id: "p", title: "p", sources: { main: { repo, head }, ...extra },
    blocks: [{ id: "C1", kind: "code", source: "main", path: "a.py", lines: [[1, 1]] }, { id: "T1", kind: "text", content: "x" }],
    canvases: [{ id: "c", title: "c", placements: ["C1", "T1"] }],
  }));
  const calls = [];
  const real = (r, list) => new Promise(ok => { try { ok(execFileSync("git", ["-C", r, "rev-parse", ...list.map(x => `${x}^{commit}`)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n")); } catch { ok(null); } });
  const read = createProvenanceReader({ revParse: (r, list) => { calls.push(list.join(",")); return real(r, list); } });
  return { base, repo, git, file, write, calls, read };
}

test("git is asked once while nothing moved; a commit, a moved tag, packed refs and an edited description ask again", async t => {
  const { git, file, write, calls, read } = setup(t);
  write("main");
  const sha = () => git("rev-parse", "HEAD");
  const c1 = async () => (await read(file)).provenance.get("C1");
  assert.deepEqual(await c1(), { ok: true, value: { namespace: "", sourceId: "main", path: "a.py", sha: sha() } });
  assert.deepEqual((await read(file)).provenance.get("T1"), { ok: true, value: { namespace: "", sourceId: null, path: "", sha: null } });
  assert.equal(calls.length, 1, "kept");
  git("commit", "-q", "--allow-empty", "-m", "two");
  assert.equal((await c1()).value.sha, sha(), "the branch moved");
  assert.equal(calls.length, 2);
  await c1();
  assert.equal(calls.length, 2);
  git("pack-refs", "--all");
  assert.equal((await c1()).value.sha, sha(), "packed: asked again, the same commit");
  assert.equal(calls.length, 3);
  write("v1");
  const v1 = git("rev-parse", "v1^{commit}");
  assert.equal((await c1()).value.sha, v1, "another head in the description");
  git("tag", "-f", "v1", "HEAD");
  assert.equal((await c1()).value.sha, sha(), "a moved tag is seen");
  assert.notEqual(v1, sha());
  const n = calls.length;
  await c1();
  assert.equal(calls.length, n);
  // Only the description changes (another path, the same ref): the new path, not a kept answer.
  writeFileSync(file, readFileSync(file, "utf8").replace('"path":"a.py"', '"path":"b.py"'));
  assert.equal((await c1()).value.path, "b.py");
  // A ref that lives only in packed-refs: deleting it rewrites that file alone, and is seen.
  git("pack-refs", "--all");
  assert.equal((await c1()).ok, true);
  git("tag", "-d", "v1");
  assert.equal((await c1()).ok, false, "the tag is gone");
});

test("a ref expression asks git every time; an unresolved head is an error entry, asked again next time", async t => {
  const { git, file, write, calls, read } = setup(t);
  write("main~0");
  assert.equal(refsSignature(join(file, "..", "repo"), ["main~0"]), null);
  assert.equal((await read(file)).provenance.get("C1").value.sha, git("rev-parse", "HEAD"));
  await read(file);
  assert.equal(calls.length, 2, "never kept");
  write("no-such-ref");
  const r = (await read(file)).provenance.get("C1");
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /full commit/);
  await read(file);
  assert.equal(calls.length, 4, "an unresolved ref is not kept: fixing it is seen at once");
  git("branch", "no-such-ref");
  assert.equal((await read(file)).provenance.get("C1").value.sha, git("rev-parse", "HEAD"));
});

test("a folder source asks no git and has no revision", async t => {
  const { base, file, calls, read } = setup(t);
  const dir = join(base, "work");
  mkdirSync(dir);
  writeFileSync(file, JSON.stringify({
    format: "canvas-project/1", id: "p", title: "p", sources: { work: { dir } },
    blocks: [{ id: "C1", kind: "code", path: "missing.py", lines: [[1, 1]] }],
    canvases: [{ id: "c", title: "c", placements: ["C1"] }],
  }));
  assert.deepEqual((await read(file)).provenance.get("C1"), { ok: true, value: { namespace: "", sourceId: "work", path: "missing.py", sha: null } });
  assert.equal(calls.length, 0);
});
