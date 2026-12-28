// A git source when git itself cannot be started (core/lib/source.mjs): the build says git is missing, not that a
// ref is missing. The child gets an empty PATH, so "git" is not found; the same review with git found and a ref that
// does not exist still reports the ref.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURE = join(ROOT, "core/test/fixtures/diff-pair");
const build = (dir, env) => spawnSync(process.execPath, [join(ROOT, "core/build.mjs"), dir, "--check"], { encoding: "utf8", env });
const review = head => {
  const r = JSON.parse(readFileSync(join(FIXTURE, "review.json"), "utf8"));
  r.sources.main = { ...r.sources.main, repo: join(FIXTURE, "repo"), head };
  const dir = mkdtempSync(join(tmpdir(), "nogit-"));
  writeFileSync(join(dir, "review.json"), JSON.stringify(r));
  return dir;
};

test("git not on PATH: the error names git, not the ref", () => {
  const r = build(review("v-head"), { PATH: "" });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const out = r.stdout + r.stderr;
  assert.match(out, /sources\.main: git could not be started \(ENOENT\): a git source needs git on PATH/);
  assert.doesNotMatch(out, /is not a commit/);
});

test("git found and the ref missing: the error names the ref", () => {
  const r = build(review("no-such-ref"), process.env);
  assert.equal(r.status, 1);
  const out = r.stdout + r.stderr;
  assert.match(out, /sources\.main\.head: "no-such-ref" is not a commit/);
  assert.doesNotMatch(out, /could not be started/);
});

test("git found and the refs present: the check passes", () => {
  const r = build(review("v-head"), process.env);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
