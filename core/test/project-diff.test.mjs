// A Project (and the Workspace that serves it) does not show Diff blocks this wave: a structured import of a review
// with Diff blocks, or a Diff block of the project's own, is refused when the project is loaded, before anything is
// written. Projects without Diff read as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../lib/project.mjs";
import { openProjects } from "../persist/node.mjs";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PAIR = join(ROOT, "core/test/fixtures/diff-pair");

const tree = dir => readdirSync(dir, { recursive: true }).sort().map(p => [p, statSync(join(dir, p)).isFile() ? readFileSync(join(dir, p), "utf8") : null]);

test("importing a review with Diff blocks into a Project is refused with the reason", () => {
  const r = loadProject({ format: "canvas-project/1", id: "p", title: "P", imports: [{ review: PAIR, as: "pr" }] }, { baseDir: ROOT });
  assert.equal(r.model, null);
  assert.match(r.errors.join("\n"), /imports\[0\] \(.*diff-pair\): D1, D2, D3, .*D12: Diff blocks are not supported in a Project yet/);
});

test("a Diff block of the project's own is refused, with no confusing version hint", () => {
  const r = loadProject({ format: "canvas-project/1", id: "p", title: "P", canvases: [], blocks: [{ id: "D1", kind: "diff", path: "a.py" }, { id: "T1", kind: "text", content: "x" }] }, { baseDir: ROOT });
  assert.equal(r.model, null);
  assert.deepEqual(r.errors, ["blocks[0] (D1): Diff blocks are not supported in a Project yet (a Project shows code, text, explanations and comments); build the review with Diff blocks on its own"]);
});

test("the Workspace store refuses such a project when it opens it and writes nothing; the others open", t => {
  const root = mkdtempSync(join(tmpdir(), "canvas-diff-project-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "withdiff"));
  cpSync(join(PAIR, "review.json"), join(root, "withdiff", "review.json"));
  writeFileSync(join(root, "withdiff", "project.json"), JSON.stringify({ format: "canvas-project/1", id: "withdiff", title: "With diff", imports: [{ review: "review.json" }], canvases: [] }));
  mkdirSync(join(root, "plain"));
  writeFileSync(join(root, "plain", "project.json"), JSON.stringify({ format: "canvas-project/1", id: "plain", title: "Plain", blocks: [{ id: "T1", kind: "text", content: "a" }], canvases: [{ id: "main", title: "Main", placements: ["T1"] }] }));
  const before = tree(join(root, "withdiff"));
  const s = openProjects(root);
  assert.deepEqual(s.getState().projects.map(p => p.id), ["plain"]);
  assert.ok(s.problems.some(p => /Diff blocks are not supported in a Project yet/.test(p)), s.problems.join("\n"));
  assert.deepEqual(tree(join(root, "withdiff")), before, "nothing written in the refused project");
});
