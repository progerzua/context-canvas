// The Sequential projection (core/state/sequence.ts) on the synthetic example examples/reading: both sources,
// repeats, the empty set, ambiguous ids, the old group, a block taken off and placed back, the stability of an own
// step's address after a reorder, an unresolved origin, and the fallback anchor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../lib/project.mjs";
import { normalizeProvenance, parseSequentialState } from "../state/dist/reading.js";
import { projectInput, readCollection } from "../state/dist/collection.js";
import { captureState, errorView, loadingView, projectReading, restoreAnchor, sourcesOf } from "../state/dist/sequence.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EX = join(ROOT, "examples", "reading");
const TOUR = JSON.parse(readFileSync(join(EX, "tour-t.json"), "utf8"));
const ALL = { kind: "all" };
const T = { kind: "tour", tour: "t" };
const WALK = { kind: "tour", tour: "ns/walk" };

const revParse = (repo, ref) => { try { return execFileSync("git", ["-C", repo, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
function open(file) {
  const r = loadProject(file, { resolve: false });
  assert.deepEqual(r.errors, []);
  const input = projectInput(r.model);
  assert.equal(input.ok, true);
  const prov = new Map(r.model.blocks.map(b => {
    const o = b.block.origin;
    return [b.gid, normalizeProvenance({ ns: b.ns, origin: o, headSha: o && o.type === "git" ? revParse(o.repo, o.headRef) : null })];
  }));
  return { input: input.value, prov };
}
const P = open(join(EX, "projects", "p", "project.json"));
const Q = open(join(EX, "projects", "q", "project.json"));
/** Collection a of p with a live state: the placements in the given order. */
const state = blocks => ({ placements: Object.fromEntries(blocks.map(b => [b, { manual: null }])) });
const read = (pr, c, st = null, tours = [TOUR]) => { const r = readCollection(pr.input, c, st, tours); assert.equal(r.ok, true, JSON.stringify(r)); return r.value; };
const view = (c, source, prov = P.prov) => projectReading(c, source, prov);

test("all: every member once, in the reading order; a move keeps it, a block taken off and placed back comes last", () => {
  const v = view(read(P, "a"), ALL);
  assert.equal(v.state, "ready");
  assert.deepEqual(v.items.map(i => [i.key, i.kind, i.targets.length, i.targets[0].range]),
    [["C1", "member", 1, null], ["E1", "member", 1, null], ["ns/C1", "member", 1, null], ["N1", "member", 1, null]]);
  assert.deepEqual(v.items[1].targets[0].address.expected, { namespace: "", sourceId: null, path: "", sha: null }, "an explanation: no git, no SHA");
  assert.match(v.items[0].targets[0].address.expected.sha, /^[0-9a-f]{40}$/);
  const moved = { placements: { ...state(["C1", "E1", "ns/C1", "N1"]).placements, E1: { manual: { x: 9, y: 9 } } } };
  assert.deepEqual(view(read(P, "a", moved), ALL).items.map(i => i.key), ["C1", "E1", "ns/C1", "N1"]);
  assert.deepEqual(view(read(P, "a", state(["E1", "ns/C1", "N1", "C1"])), ALL).items.map(i => i.key), ["E1", "ns/C1", "N1", "C1"]);
});

test("a tour: only its steps; the same block twice is two items with their own captions, lines and addresses", () => {
  const v = view(read(P, "a"), T);
  assert.equal(v.state, "ready");
  assert.equal(v.title, TOUR.title);
  assert.deepEqual(v.items.map(i => [i.key, i.kind, i.caption, i.targets[0].block, i.targets[0].range]),
    TOUR.steps.map(s => [s.occurrence, "single", s.caption, s.block, s.range ? { a: s.range[0], b: s.range[1] } : null]));
  const [intro, , risk] = v.items;
  assert.deepEqual(risk.targets[0].address, {
    project: "p", collection: "a", block: "C1", range: { a: 20, b: 23 },
    step: { project: "p", collection: "a", tour: "t", occurrence: "risk" }, expected: P.prov.get("C1").value,
  });
  assert.notDeepEqual(intro.targets[0].address, risk.targets[0].address);
  assert.equal("target" in risk.targets[0].address, false, "a single step has no target position");
  // A repeat with the same range: still two items, with different captions.
  const twice = { id: "twice", title: "", steps: [
    { occurrence: "one", block: "C1", range: [20, 23], caption: "перше" },
    { occurrence: "two", block: "C1", range: [20, 23], caption: "друге" },
  ] };
  const w = view(read(P, "a", null, [twice]), { kind: "tour", tour: "twice" });
  assert.deepEqual(w.items.map(i => [i.key, i.caption, i.targets[0].range]), [["one", "перше", { a: 20, b: 23 }], ["two", "друге", { a: 20, b: 23 }]]);
  assert.equal(w.title, "twice", "no title: the id");
  assert.deepEqual(sourcesOf(read(P, "a")).map(s => [s.source, s.steps]), [[ALL, 4], [T, 3], [WALK, 2]]);
});

test("empty, gone and broken are different states", () => {
  const empty = view(read(P, "a", state([]), []), ALL);
  assert.equal(empty.state, "empty");
  assert.equal(view(read(P, "a"), { kind: "tour", tour: "nope" }).state, "route-gone");
  assert.equal(loadingView({ project: "p", collection: "a" }, ALL).state, "loading");
  const err = errorView({ project: "p", collection: "a" }, T, ["boom"]);
  assert.deepEqual([err.state, err.message], ["error", "boom"]);
});

test("an old route: one group item with its shared caption and all targets, one of them off the Collection", () => {
  const v = view(read(P, "a"), WALK);
  assert.equal(v.state, "ready");
  assert.deepEqual(v.items.map(i => [i.key, i.kind, i.targets.length]), [["1", "group", 1], ["2", "group", 2]]);
  const g = v.items[1];
  assert.equal(g.caption, "Спільний підпис для обох цілей групи.");
  assert.equal(g.note, "C2 не входить у Collection A");
  assert.deepEqual(g.group, { targets: [{ block: "ns/C1", range: { a: 12, b: 13 } }, { block: "ns/C2", range: { a: 14, b: 15 } }] });
  const [on, off] = g.targets;
  assert.deepEqual([on.status, on.address.target, on.address.step.occurrence], ["on", 0, "2"]);
  assert.deepEqual([off.status, off.range, "address" in off], ["off-collection", { a: 14, b: 15 }, false]);
  assert.match(off.message, /ns\/C2/);
});

test("the last block of a namespace taken off hides its route; placed back, the route reads the same again", () => {
  const before = view(read(P, "a"), WALK);
  const gone = view(read(P, "a", state(["C1", "E1", "N1"])), WALK);
  assert.equal(gone.state, "route-gone");
  assert.match(gone.message, /ns\/walk/);
  const back = view(read(P, "a", state(["C1", "E1", "N1", "ns/C1"])), WALK);
  assert.deepEqual(back, before);
});

test("a step whose block was taken off keeps its caption and lines, says why, and reads on again when placed back", () => {
  const off = view(read(P, "a", state(["E1", "ns/C1", "N1"])), T);
  assert.deepEqual(off.items.map(i => [i.key, i.caption, i.targets[0].status, i.targets[0].range]),
    [["intro", TOUR.steps[0].caption, "off-collection", { a: 8, b: 23 }], ["why", TOUR.steps[1].caption, "on", null], ["risk", TOUR.steps[2].caption, "off-collection", { a: 20, b: 23 }]]);
  const back = view(read(P, "a", state(["E1", "ns/C1", "N1", "C1"])), T);
  assert.deepEqual(back, view(read(P, "a"), T), "the same article again");
});

test("ambiguous ids: C1 of p, ns/C1 of p and C1 of q are three different addresses", () => {
  const pa = view(read(P, "a"), ALL), qa = view(read(Q, "a", null, []), ALL, Q.prov);
  const addr = (v, k) => v.items.find(i => i.key === k).targets[0].address;
  const [c1, ns, q] = [addr(pa, "C1"), addr(pa, "ns/C1"), addr(qa, "C1")];
  assert.deepEqual([c1.block, c1.expected.namespace, c1.expected.path], ["C1", "", "shop/pricing.py"]);
  assert.deepEqual([ns.block, ns.expected.namespace, ns.expected.path], ["ns/C1", "ns", "shop/pricing.py"]);
  assert.deepEqual([q.project, q.collection, q.block, q.expected.path], ["q", "a", "C1", "shop/cart.py"]);
});

test("an unresolved origin: the target has no address and says why; the item and its caption stay", t => {
  // A git source whose head does not resolve.
  const base = mkdtempSync(join(tmpdir(), "canvas-sequence-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(base, "p"));
  const raw = JSON.parse(readFileSync(join(EX, "projects", "p", "project.json"), "utf8"));
  raw.sources.main = { repo: join(ROOT, "examples", "fixture", "repo"), head: "no-such-ref" };
  raw.imports = raw.imports.map(im => ({ ...im, review: join(EX, "projects", "p", im.review) }));
  writeFileSync(join(base, "p", "project.json"), JSON.stringify(raw));
  const bad = open(join(base, "p", "project.json"));
  assert.equal(bad.prov.get("C1").ok, false);
  const v = view(read(bad, "a"), T, bad.prov);
  const risk = v.items.find(i => i.key === "risk");
  assert.equal(risk.caption, TOUR.steps[2].caption);
  assert.deepEqual([risk.targets[0].status, "address" in risk.targets[0], risk.targets[0].range], ["provenance-unresolved", false, { a: 20, b: 23 }]);
  assert.match(risk.targets[0].message, /C1/);
  assert.equal(v.items.find(i => i.key === "why").targets[0].status, "on", "an explanation needs no git");
  // A block with no origin entry at all is unresolved too, never addressed without an expectation.
  const none = view(read(P, "a"), T, new Map());
  assert.ok(none.items.every(i => i.targets.every(x => x.status === "provenance-unresolved")));
});

test("an own step keeps its address and its place when the tour is reordered", () => {
  const v1 = view(read(P, "a"), T);
  const saved = captureState(v1, "risk", -12);
  const reordered = { ...TOUR, steps: [TOUR.steps[2], TOUR.steps[0], TOUR.steps[1]] };
  const v2 = view(read(P, "a", null, [reordered]), T);
  const r1 = v1.items.find(i => i.key === "risk"), r2 = v2.items.find(i => i.key === "risk");
  assert.notEqual(r1.n, r2.n, "its number changed");
  assert.deepEqual(r2.targets[0].address, r1.targets[0].address, "its address did not");
  assert.deepEqual(restoreAnchor(parseSequentialState(JSON.parse(JSON.stringify(saved))), v2), { key: "risk", offset: -12, why: null });
});

test("the fallback anchor: the nearest next of the previous order, then the previous, then the start", () => {
  const v = view(read(P, "a"), ALL);
  const saved = captureState(v, "E1", 30);
  assert.deepEqual(saved.order, ["C1", "E1", "ns/C1", "N1"]);
  assert.deepEqual(restoreAnchor(saved, v), { key: "E1", offset: 30, why: null });
  const at = blocks => restoreAnchor(saved, view(read(P, "a", state(blocks)), ALL));
  assert.equal(at(["C1", "ns/C1", "N1"]).key, "ns/C1", "next");
  assert.equal(at(["C1", "N1"]).key, "N1", "the nearest next still there");
  const prev = at(["C1"]);
  assert.deepEqual([prev.key, prev.offset], ["C1", 0]);
  assert.match(prev.why, /попередній/);
  assert.equal(at([]).key, null, "nothing left: the start");
  const lone = captureState(v, "E1", 30);
  const gone = restoreAnchor({ ...lone, order: ["E1"] }, view(read(P, "a", state(["C1"])), ALL));
  assert.deepEqual([gone.key, gone.offset], [null, 0]);
  assert.match(gone.why, /початку/);
  // Not this article: the start, no message.
  assert.deepEqual(restoreAnchor(saved, view(read(P, "a"), T)), { key: null, offset: 0, why: null });
  assert.deepEqual(restoreAnchor({ ...saved, ref: { project: "q", collection: "a" } }, v), { key: null, offset: 0, why: null });
  assert.deepEqual(restoreAnchor(parseSequentialState({ broken: true }), v), { key: null, offset: 0, why: null });
  assert.deepEqual(restoreAnchor(saved, loadingView(v.ref, ALL)), { key: null, offset: 0, why: null });
});

test("an old route: another group under the same number goes to the start with a message; the same group stays", () => {
  const v = view(read(P, "a"), WALK);
  const saved = captureState(v, "2", 40);
  assert.deepEqual(saved.group, v.items[1].group);
  // Unchanged group: the same place.
  assert.deepEqual(restoreAnchor(parseSequentialState(JSON.parse(JSON.stringify(saved))), v), { key: "2", offset: 40, why: null });
  // The review was edited: its steps swapped, so number 2 now holds the other step.
  const p2 = { ...P.input, imported: P.input.imported.map(t => (t.id === "walk" ? { ...t, steps: [t.steps[1], t.steps[0]] } : t)) };
  const v2 = projectReading(readCollection(p2, "a", null, [TOUR]).value, WALK, P.prov);
  assert.notDeepEqual(v2.items[1].group, saved.group);
  const a = restoreAnchor(saved, v2);
  assert.deepEqual([a.key, a.offset], [null, 0]);
  assert.match(a.why, /інший/);
  // A number that is gone: the start too, never a neighbour by number.
  const short = { ...P.input, imported: P.input.imported.map(t => (t.id === "walk" ? { ...t, steps: [t.steps[0]] } : t)) };
  const v3 = projectReading(readCollection(short, "a", null, [TOUR]).value, WALK, P.prov);
  const b = restoreAnchor(saved, v3);
  assert.equal(b.key, null);
  assert.match(b.why, /немає/);
  // A saved state without its group on a group step is not trusted either.
  assert.equal(restoreAnchor({ ...saved, group: null }, v).key, null);
});
