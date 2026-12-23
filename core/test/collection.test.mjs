// The read model of a Collection (core/state/collection.ts): membership, reading order, manual layout, the
// Collection's own tours and the imported reviews' routes, read from a project and its canvas state. No DOM.
// The project: examples/project-shop, two reviews (money, validation) whose C1 are different blocks, and money/C1
// and N1 placed on both collections (overview, investigate).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../lib/project.mjs";
import { applyCommand, canvasKey, seed } from "../state/dist/commands.js";
import { projectInput, readCollection, validateTour } from "../state/dist/collection.js";
import { decodeCanvasFile, encodeCanvasFile } from "../persist/dist/format.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SHOP = join(ROOT, "examples", "project-shop", "project.json");

const loaded = loadProject(SHOP, { resolve: true });
assert.deepEqual(loaded.errors, []);
const P = (() => { const r = projectInput(loaded.model); assert.ok(r.ok, JSON.stringify(r)); return r.value; })();
const CAT = { sets: { shop: P.blocks.map(b => b.gid) } };
const fresh = () => seed([{ id: "shop", title: "Shop", set: "shop", canvases: loaded.model.canvases }]);
const canvasOf = (s, c) => s.canvases[canvasKey("shop", c)];
let seq = 0;
const apply = (s, kind, canvas, extra) => {
  const r = applyCommand(s, { kind, id: `t${++seq}`, project: "shop", canvas, ...extra }, CAT);
  assert.equal(r.result.ok, true, JSON.stringify(r.result));
  return r.state;
};
const read = (c, state, tours) => {
  const r = readCollection(P, c, state, tours);
  assert.ok(r.ok, JSON.stringify(r));
  return r.value;
};
const order = col => col.members.map(m => m.block);
const at = (col, b) => col.members.find(m => m.block === b);

// A tour of overview: the same block twice with different comments, and a range.
const TOUR = { id: "why-cents", title: "Чому центи", steps: [
  { occurrence: "intro", block: "money/E1", caption: "Що змінилось." },
  { occurrence: "round", block: "money/C1", range: [8, 9], caption: "Округлення до центів." },
  { occurrence: "ask", block: "money/Q1", caption: "Питання рев’юера." },
  { occurrence: "round-again", block: "money/C1", range: [12, 13], caption: "Те саме місце, інше питання." },
] };

test("strict TypeScript: the collection module compiles with no errors", () => {
  execFileSync(join(ROOT, "node_modules", ".bin", "tsc"), ["-p", join(ROOT, "core", "state"), "--noEmit"], { stdio: "pipe" });
});

test("membership, order and layout of two collections come from their own placements", () => {
  for (const state of [null, "store"]) {
    const s = state && fresh();
    const ov = read("overview", s && canvasOf(s, "overview"));
    const inv = read("investigate", s && canvasOf(s, "investigate"));
    assert.deepEqual(order(ov), ["money/E1", "money/C1", "money/Q1", "N1"], "declaration order");
    assert.deepEqual(order(inv), ["money/C1", "validation/C2", "validation/Q1", "F1", "N1", "L1"]);
    assert.deepEqual(ov.members.map(m => m.index), [0, 1, 2, 3]);
    assert.deepEqual(at(ov, "money/C1").manual, { x: 0, y: 400 });
    assert.deepEqual(at(inv, "money/C1").manual, { x: 900, y: 0 }, "one block, two positions");
    assert.equal(at(ov, "N1").manual, null, "no manual position: the page places it");
    assert.deepEqual([ov.project, ov.collection, ov.title], ["shop", "overview", "Огляд змін"]);
  }
});

test("a move changes the position only: never the order, never the other collection", () => {
  let s = fresh();
  const invBefore = read("investigate", canvasOf(s, "investigate"));
  s = apply(s, "move", "overview", { block: "money/E1", expect: null, to: { x: 5000, y: -300 } });
  s = apply(s, "move", "overview", { block: "money/C1", expect: { x: 0, y: 400 }, to: { x: -800, y: 9000 } });
  const ov = read("overview", canvasOf(s, "overview"));
  assert.deepEqual(order(ov), ["money/E1", "money/C1", "money/Q1", "N1"]);
  assert.deepEqual(at(ov, "money/C1").manual, { x: -800, y: 9000 });
  assert.deepEqual(read("investigate", canvasOf(s, "investigate")), invBefore);
});

test("unplace → place: the block comes back last, at its remembered position; the other collection is untouched", () => {
  let s = fresh();
  const invBefore = read("investigate", canvasOf(s, "investigate"));
  s = apply(s, "unplace", "overview", { block: "money/C1" });
  assert.deepEqual(order(read("overview", canvasOf(s, "overview"))), ["money/E1", "money/Q1", "N1"]);
  s = apply(s, "place", "overview", { block: "money/C1" });
  const ov = read("overview", canvasOf(s, "overview"));
  assert.deepEqual(order(ov), ["money/E1", "money/Q1", "N1", "money/C1"], "the default order puts a returned block last");
  assert.deepEqual(at(ov, "money/C1").manual, { x: 0, y: 400 }, "its position is remembered");
  assert.deepEqual(read("investigate", canvasOf(s, "investigate")), invBefore);
  // A block new to the collection comes last too.
  s = apply(s, "place", "overview", { block: "validation/C1" });
  assert.equal(order(read("overview", canvasOf(s, "overview"))).at(-1), "validation/C1");
});

test("a tour: one target per step; the same block twice is two occurrences with their own comments and addresses", () => {
  const v = validateTour(P, "overview", null, TOUR);
  assert.ok(v.ok, JSON.stringify(v));
  const t = read("overview", null, [v.value]).tours[0];
  assert.equal(t.kind, "collection");
  const twice = t.steps.filter(s => s.target.block === "money/C1");
  assert.equal(twice.length, 2);
  assert.deepEqual(twice.map(s => [s.address.occurrence, s.target.range, s.caption]), [
    ["round", { a: 8, b: 9 }, "Округлення до центів."],
    ["round-again", { a: 12, b: 13 }, "Те саме місце, інше питання."],
  ]);
  assert.deepEqual(t.steps[1].address, { project: "shop", collection: "overview", tour: "why-cents", occurrence: "round" });
  assert.deepEqual(t.steps.map(s => s.n), [1, 2, 3, 4]);
  assert.ok(t.steps.every(s => s.target.status === "on"));
});

test("reading the same tour twice gives the same steps, text and addresses", () => {
  const s = fresh();
  const a = read("overview", canvasOf(s, "overview"), [TOUR]);
  const b = read("overview", canvasOf(s, "overview"), [TOUR]);
  assert.deepEqual(a, b);
  assert.notEqual(a.tours[0].steps[0], b.tours[0].steps[0], "fresh objects: a reader cannot change the next read");
});

test("a tour target taken off the collection keeps its step, range and comment as off-collection, and comes back", () => {
  let s = fresh();
  s = apply(s, "unplace", "overview", { block: "money/C1" });
  const off = read("overview", canvasOf(s, "overview"), [TOUR]).tours[0];
  assert.equal(off.steps.length, 4, "no step is dropped or renumbered");
  assert.deepEqual(off.steps.map(x => x.target.status), ["on", "off-collection", "on", "off-collection"]);
  assert.deepEqual([off.steps[1].target.range, off.steps[1].caption, off.steps[1].n], [{ a: 8, b: 9 }, "Округлення до центів.", 2]);
  // A new tour cannot be made with it while it is off.
  const v = validateTour(P, "overview", canvasOf(s, "overview"), TOUR);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some(e => /money\/C1 is not in collection overview/.test(e)), v.errors.join("\n"));
  s = apply(s, "place", "overview", { block: "money/C1" });
  const back = read("overview", canvasOf(s, "overview"), [TOUR]).tours[0];
  assert.ok(back.steps.every(x => x.target.status === "on"));
  assert.deepEqual(back.steps.map(x => x.address), read("overview", null, [TOUR]).tours[0].steps.map(x => x.address));
});

test("the tours of two collections are independent with a shared block", () => {
  const inv = { id: "why-cents", title: "Інший тур з тим самим id", steps: [
    { occurrence: "round", block: "money/C1", range: [8, 9], caption: "Тут інший коментар." },
  ] };
  assert.ok(validateTour(P, "investigate", null, inv).ok);
  const a = read("overview", null, [TOUR]).tours[0].steps[1], b = read("investigate", null, [inv]).tours[0].steps[0];
  assert.equal(a.target.block, b.target.block);
  assert.notDeepEqual(a.address, b.address, "the collection is part of the address");
  assert.notEqual(a.caption, b.caption);
});

test("a tour is refused for: unknown block (with a hint across two reviews), another collection's block, lines not shown, bad ids", () => {
  const bad = (steps, extra = {}) => {
    const v = validateTour(P, "overview", null, { id: "t", title: "T", steps, ...extra });
    assert.equal(v.ok, false, JSON.stringify(steps));
    return v.errors.join("\n");
  };
  const s = (block, more = {}) => ({ occurrence: "a", block, caption: "c", ...more });
  assert.match(bad([s("C1")]), /"C1" is not a block of project shop \(did you mean money\/C1 or validation\/C1\?\)/);
  assert.match(bad([s("money/Z9")]), /"money\/Z9" is not a block of project shop/);
  assert.match(bad([s("validation/C1")]), /validation\/C1 is not in collection overview/, "a block of the project but not of this collection");
  assert.match(bad([s("F1")]), /F1 is not in collection overview/);
  assert.match(bad([s("money/C1", { range: [14, 15] })]), /money\/C1:14-15 — lines 14, 15 not shown/);
  assert.match(bad([s("money/C1", { range: [9, 8] })]), /range ends before it starts/);
  assert.match(bad([s("money/C1", { range: [0, 1] })]), /range must be \[from, to\]/);
  assert.match(bad([s("N1", { range: [1, 1] })]), /N1 shows no lines/);
  assert.match(bad([s("money/E1"), s("money/Q1")]), /occurrence a is already used by step 0/);
  assert.match(bad([s("money/E1", { occurrence: "__proto__" })]), /occurrence must match/);
  assert.match(bad([s("money/E1", { caption: " " })]), /caption is required/);
  assert.match(bad([s("money/E1", { extra: 1 })]), /unknown field "extra"/);
  assert.match(bad([]), /steps must be a non-empty list/);
  assert.match(bad([s("money/E1")], { id: "constructor" }), /tour.id must match/);
  assert.equal(validateTour(P, "nowhere", null, TOUR).ok, false);
  assert.equal(validateTour(P, "overview", null, null).ok, false);
});

test("reading a tour whose block is no longer in the project is an error, never a guess", () => {
  const r = readCollection(P, "overview", null, [{ ...TOUR, steps: [{ occurrence: "x", block: "money/C9", caption: "c" }] }]);
  assert.equal(r.ok, false);
  assert.match(r.errors.join("\n"), /money\/C9" is not a block of project shop/);
  assert.equal(readCollection(P, "nowhere", null).ok, false);
});

test("imported routes: ns/tour for each namespace with a member; group steps whole, missing targets marked", () => {
  const ov = read("overview", null), inv = read("investigate", null);
  assert.deepEqual(ov.routes.map(r => r.id), ["money/base"], "no validation block on overview");
  assert.deepEqual(inv.routes.map(r => r.id), ["money/base", "validation/checks"]);
  const step3 = inv.routes[0].steps[2];
  assert.equal(step3.kind, "group");
  assert.deepEqual(step3.targets, [
    { block: "money/Q1", range: null, status: "off-collection" },
    { block: "money/C1", range: { a: 12, b: 13 }, status: "on" },
    { block: "money/C2", range: { a: 17, b: 19 }, status: "off-collection" },
  ], "local ids of the review become its global ids; one step, its targets in order");
  assert.equal(inv.routes[0].steps.length, 3, "not split");
  assert.deepEqual(step3.address, { project: "shop", collection: "investigate", tour: "money/base", occurrence: "3" });
  // validation's C1 is its own block, not money's.
  assert.equal(inv.routes[1].steps[0].targets[0].block, "validation/C1");
  assert.ok(ov.routes.every(r => r.kind === "imported") && ov.tours.length === 0, "imported routes are not the collection's tours");
  assert.deepEqual(read("overview", null, [TOUR]).routes, ov.routes);
});

test("an imported route hides with the last member of its namespace and comes back the same: id, source, steps, targets", () => {
  let s = fresh();
  const before = read("investigate", canvasOf(s, "investigate")).routes;
  assert.deepEqual(before.map(r => r.id), ["money/base", "validation/checks"]);
  s = apply(s, "unplace", "investigate", { block: "money/C1" });             // the only money block there
  assert.deepEqual(read("investigate", canvasOf(s, "investigate")).routes.map(r => r.id), ["validation/checks"]);
  s = apply(s, "place", "investigate", { block: "money/C1" });
  const after = read("investigate", canvasOf(s, "investigate")).routes;
  assert.deepEqual(after, before, "the same id, namespace, title, steps, addresses and targets");
  // A second hide and return gives the same again: nothing counts reads or returns.
  s = apply(s, "unplace", "investigate", { block: "money/C1" });
  s = apply(s, "place", "investigate", { block: "money/C1" });
  assert.deepEqual(read("investigate", canvasOf(s, "investigate")).routes, before);
});

test("an old group step with the same block twice keeps both ranges and one caption", () => {
  const p = { ...P, imported: [{ ns: "money", id: "two", title: "Two", steps: [
    { title: "", caption: "Два місця одного файлу.", focus: [{ block: "C1", a: 8, b: 9 }, { block: "C1", a: 12, b: 13 }, { block: "E1" }] },
  ] }] };
  const r = readCollection(p, "overview", null);
  assert.ok(r.ok);
  const [step] = r.value.routes[0].steps;
  assert.deepEqual(step.targets.map(t => [t.block, t.range]), [["money/C1", { a: 8, b: 9 }], ["money/C1", { a: 12, b: 13 }], ["money/E1", null]]);
  assert.equal(r.value.routes[0].steps.length, 1);
});

test("round trip: the state written to a canvas file and read back gives the same collection", () => {
  let s = fresh();
  s = apply(s, "move", "investigate", { block: "F1", expect: null, to: { x: 40, y: 60 } });
  s = apply(s, "unplace", "investigate", { block: "validation/C2" });
  s = apply(s, "place", "investigate", { block: "validation/C2" });
  const c = canvasOf(s, "investigate");
  const back = decodeCanvasFile(encodeCanvasFile("investigate", c, null, []), "f", "investigate", new Set(CAT.sets.shop));
  assert.ok(back.ok, JSON.stringify(back));
  assert.deepEqual(read("investigate", back.value.state, [TOUR]), read("investigate", c, [TOUR]));
  assert.deepEqual(order(read("investigate", back.value.state)), ["money/C1", "validation/Q1", "F1", "N1", "L1", "validation/C2"]);
});

test("projectInput refuses what is not a loaded project", () => {
  for (const v of [null, {}, { project: { id: "p" } }, { project: { id: "p" }, blocks: [{}], canvases: [], namespaces: {} }]) assert.equal(projectInput(v).ok, false);
});
