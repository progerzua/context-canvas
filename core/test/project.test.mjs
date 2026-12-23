// Task 1.1: a Project owns blocks and links; canvases place them. Identity, format, duplicates, unknown refs,
// and the old workspace read as projects.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject, projectsFromWorkspace, gid } from "../lib/project.mjs";
import { normalize } from "../lib/describe.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EX = join(ROOT, "examples");
const SHOP = join(EX, "project-shop", "project.json");
const base = () => JSON.parse(readFileSync(SHOP, "utf8"));
const errorsOf = (raw, resolve = false) => loadProject(raw, { baseDir: join(EX, "project-shop"), resolve }).errors;

test("the example project loads and resolves (code read, cross-namespace lines checked)", () => {
  const r = loadProject(SHOP, { resolve: true });
  assert.deepEqual(r.errors, []);
});

test("C1 of two imported reviews are two different blocks", () => {
  const { model } = loadProject(SHOP);
  const ids = model.blocks.map(b => b.gid);
  assert.ok(ids.includes("money/C1") && ids.includes("validation/C1"));
  assert.equal(new Set(ids).size, ids.length);
  const a = model.blocks.find(b => b.gid === "money/C1"), b = model.blocks.find(b => b.gid === "validation/C1");
  assert.equal(a.block.path, "shop/pricing.py");
  assert.equal(b.block.path, "shop/cart.py");
});

test("one block on two canvases with different geometry; placements without geometry are left to the page", () => {
  const { model } = loadProject(SHOP);
  const at = (c, g) => model.canvases.find(x => x.id === c).placements.find(p => p.block === g);
  assert.deepEqual(at("overview", "money/C1"), { block: "money/C1", x: 0, y: 400 });
  assert.deepEqual(at("investigate", "money/C1"), { block: "money/C1", x: 900, y: 0 });
  assert.deepEqual(at("overview", "N1"), { block: "N1" });
});

test("links are global: inside an import they keep their namespace, project blocks may cross", () => {
  const { model } = loadProject(SHOP);
  const s = l => `${l.from}->${l.to}${l.a ? `:${l.a}-${l.b}` : ""}`;
  const all = model.links.map(s);
  assert.ok(all.includes("money/Q1->money/C1:12-13"));          // demo-a's Q1 → its own C1
  assert.ok(all.includes("validation/Q1->validation/C2:21-21")); // demo-b's Q1 → its own C2
  assert.ok(all.includes("N1->money/C1:8-9") && all.includes("N1->validation/C2:21-22") && all.includes("N1->F1:17-19"));
});

test("a project needs only an id and a name", () => {
  const r = loadProject({ format: "canvas-project/1", id: "p", title: "Нова задача", canvases: [] });
  assert.deepEqual(r.errors, []);
  assert.equal(r.model.blocks.length, 0);
});

test("a namespaced ref outside a project is an error", () => {
  const r = normalize({ format: "canvas-review/1", id: "r", authors: { a: "A" }, blocks: [{ id: "Q1", kind: "comment", author: "a", html: "[[money/C1]]" }] }, { baseDir: "/tmp" });
  assert.ok(r.errors.some(e => /"money\/C1" names another namespace; that is only valid inside a project/.test(e)), r.errors.join("\n"));
});

const cases = [
  ["no name", d => { delete d.title; }, /^title: a project needs a name/],
  ["duplicate canvas id", d => { d.canvases[1].id = "overview"; }, /^canvases\[1\] \(overview\): duplicate canvas id, first at canvases\[0\]/],
  ["a block placed twice on one canvas", d => { d.canvases[0].placements.push("money/E1"); }, /^canvases\[0\] \(overview\)\.placements\[4\]: money\/E1 is already placed on this canvas at canvases\[0\] \(overview\)\.placements\[0\]/],
  ["placement of an unknown block", d => { d.canvases[0].placements.push("money/C9"); }, /placements\[4\]: "money\/C9" is not a block of this project/],
  ["placement by a local id names the candidates", d => { d.canvases[0].placements.push("C1"); }, /"C1" is not a block of this project \(did you mean money\/C1 or validation\/C1\?\)/],
  ["placement with x but no y", d => { d.canvases[0].placements.push({ block: "validation/E1", x: 3 }); }, /give both "x" and "y"/],
  ["ref to a block of an unknown namespace", d => { d.blocks[1].html = "[[other/C1]]"; }, /blocks\[1\] \(N1\)\.html: points at missing block other\/C1/],
  ["ref to a missing block of a known namespace", d => { d.blocks[1].html = "[[money/C9:1]]"; }, /points at missing block money\/C9/],
  ["line range on a non-code block across namespaces", d => { d.blocks[1].html = "[[money/Q1:3]]"; }, /money\/Q1 is not a code block/],
  ["duplicate project block id", d => { d.blocks.push({ id: "N1", kind: "explain", html: "x" }); }, /blocks\[\d+\] \(N1\): duplicate id/],
  ["the same review imported twice", d => { d.imports.push({ review: "../demo-a", as: "money2" }); }, /^imports\[2\]: the same review is already imported at imports\[0\]/],
  ["two imports in one namespace", d => { d.imports[1].as = "money"; }, /^imports\[1\]: namespace "money" is already used by imports\[0\]/],
  ["unknown field", d => { d.canvas = []; }, /^\(top\): unknown field "canvas"/],
  // Review by Architect: as=["money"] passed KEY_RE (the array coerces to "money"), collided with as="money"
  // of the other import and silently dropped blocks.
  ["an explicit as that is not a string", d => { d.imports[0].as = ["money"]; d.imports[1].as = "money"; }, /^imports\[0\]\.as: must be a string \(got \["money"\]\)/],
  ["as as a number", d => { d.imports[0].as = 7; }, /^imports\[0\]\.as: must be a string/],
];
for (const [name, f, re] of cases) test(`project error: ${name}`, () => {
  const d = base(); f(d);
  const errs = errorsOf(d);
  assert.ok(errs.some(e => re.test(e)), `expected ${re}, got:\n  ${errs.join("\n  ")}`);
});

test("no block is lost: every block of every import and of the project is in the model", () => {
  const { model } = loadProject(SHOP);
  const expected = 3 + 5 + 4;                                   // own F1 N1 L1, demo-a 5, demo-b 4
  assert.equal(model.blocks.length, expected);
  assert.equal(new Set(model.blocks.map(b => b.gid)).size, expected);
});

test("cross-namespace lines are checked once the code is read", () => {
  const d = base(); d.blocks[1].html = "[[money/C1:14-15]]";   // demo-a's C1 skips lines 14–15
  const errs = errorsOf(d, true);
  assert.ok(errs.some(e => /money\/C1:14-15 — lines 14, 15 not shown in money\/C1/.test(e)), errs.join("\n"));
});

test("the old workspace reads as projects: two canvases of one review share the same blocks", () => {
  const wsFile = join(EX, "workspace", "workspace.json");
  const ps = projectsFromWorkspace(JSON.parse(readFileSync(wsFile, "utf8")), dirname(wsFile));
  assert.equal(ps.length, 2);
  for (const p of ps) assert.deepEqual(loadProject(p, { baseDir: dirname(wsFile) }).errors, [], p.id);
  const shop = ps[0], [money, detail] = shop.canvases;
  assert.equal(shop.imports.length, 2);                         // demo-a once, demo-b once
  assert.deepEqual(money.placements, detail.placements);
  assert.ok(money.placements.every(g => g.startsWith("shop-money/")));
  assert.equal(gid("shop-money", "C1"), "shop-money/C1");
});

test("project page data: every block with its global id, imported refs and authors in their namespace", async () => {
  const { projectPageData } = await import("../lib/project.mjs");
  const r = loadProject(SHOP, { resolve: true });
  const { data, errors } = await projectPageData(r.model);
  assert.deepEqual(errors, []);
  assert.deepEqual(data.blocks.map(b => b.id).sort(), r.model.blocks.map(b => b.gid).sort());
  const q1 = data.blocks.find(b => b.id === "money/Q1");
  assert.match(q1.html, /data-ref="money\/C1:12-13"/);         // the review's local C1 is money's C1
  assert.doesNotMatch(q1.html, /data-ref="C1:/);
  assert.match(q1.html, /<span class="ref" data-ref="money\/C1:12-13">money\/C1 · 12–13<\/span>/);   // the label names the namespace
  assert.equal(q1.author, "money-reviewer");
  assert.ok(data.authors.some(a => a.key === "money-reviewer") && data.authors.some(a => a.key === "validation-reviewer2"));
  assert.match(data.blocks.find(b => b.id === "N1").html, /data-ref="validation\/C2:21-22"/);
  assert.equal(data.project.canvases.length, 2);
  assert.equal(data.review.storageKey, "project:shop");
  const imported = data.blocks.find(b => b.id === "money/C1");
  assert.equal(imported.provenance.namespace, "money");
  assert.match(imported.provenance.sha, /^[0-9a-f]{40}$/);
  assert.equal(imported.stamp, imported.provenance.sha.slice(0, 7));
});
