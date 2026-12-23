// The workspace description: projects, canvases, reviews; errors name their place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWorkspace, buildWorkspace } from "../lib/workspace.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EX = join(ROOT, "examples");
const write = obj => { const d = mkdtempSync(join(tmpdir(), "canvas-ws-")); writeFileSync(join(d, "workspace.json"), JSON.stringify(obj)); return join(d, "workspace.json"); };
const ws = over => ({ format: "canvas-workspace/1", id: "w", projects: [{ id: "a", canvases: [{ id: "c1", review: join(EX, "demo-a") }] }], ...over });

test("the example workspace loads: two projects, two canvases of one review in the first", () => {
  const { ws: w, errors } = loadWorkspace(join(EX, "workspace", "workspace.json"));
  assert.deepEqual(errors, []);
  assert.equal(w.projects.length, 2);
  const a = w.projects[0].canvases;
  assert.ok(a.length >= 2 && a[0].review === a[1].review);
});

test("build: one folder per review, the start page carries projects, canvases and pages", () => {
  const out = mkdtempSync(join(tmpdir(), "canvas-ws-out-"));
  const r = buildWorkspace(join(EX, "workspace", "workspace.json"), out);
  assert.deepEqual(r.errors, []);
  assert.equal(r.reviews.length, 3);
  const html = readFileSync(r.index, "utf8");
  const data = JSON.parse(html.slice(html.indexOf("const WS = ") + 11, html.indexOf(";\n", html.indexOf("const WS = "))));
  assert.equal(data.storageKey, "canvas-ws:demo-ws");
  assert.equal(data.projects[0].canvases[0].page, "reviews/shop-money/index.html");
  assert.equal(data.projects[0].canvases[1].page, "reviews/shop-money/index.html");
});

const cases = [
  ["wrong format", { format: "x" }, /^format: /],
  ["bad id", { id: "W W" }, /^id: /],
  ["duplicate project id", { projects: [{ id: "a", canvases: [{ id: "c1", review: join(EX, "demo-a") }] }, { id: "a", canvases: [{ id: "c2", review: join(EX, "demo-a") }] }] }, /projects\[1\] \(a\): duplicate project id/],
  ["duplicate canvas id across projects", { projects: [{ id: "a", canvases: [{ id: "c1", review: join(EX, "demo-a") }] }, { id: "b", canvases: [{ id: "c1", review: join(EX, "demo-b") }] }] }, /projects\[1\] \(b\)\.canvases\[0\] \(c1\): duplicate canvas id/],
  ["missing review", { projects: [{ id: "a", canvases: [{ id: "c1", review: "/nonexistent" }] }] }, /canvases\[0\] \(c1\)\.review: not found/],
  ["project without canvases", { projects: [{ id: "a", canvases: [] }] }, /projects\[0\] \(a\)\.canvases: must be a non-empty array/],
  ["unknown field", { projects: [{ id: "a", canvas: [] }] }, /unknown field "canvas"/],
];
for (const [name, over, re] of cases) test(`workspace error: ${name}`, () => {
  const { errors } = loadWorkspace(write(ws(over)));
  assert.ok(errors.some(e => re.test(e)), `expected ${re}, got:\n  ${errors.join("\n  ")}`);
});
