// Following a link (core/state/links.ts resolveLink) on examples/links: a full address with its expected origin
// or an explained refusal, "To the step" separate from the look (exact lines first, then covering, a list when
// several), the incoming direction, a see chip, a target outside the Collection, the old group, C1 twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../lib/project.mjs";
import { compareProvenance, normalizeProvenance } from "../state/dist/reading.js";
import { projectInput, readCollection } from "../state/dist/collection.js";
import { projectReading } from "../state/dist/sequence.js";
import { buildLinkIndex, linkId, resolveLink } from "../state/dist/links.js";

const EX = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "examples", "links");
const loaded = loadProject(join(EX, "projects", "p", "project.json"), { resolve: true });
assert.deepEqual(loaded.errors, []);
const M = loaded.model;
const TOUR = JSON.parse(readFileSync(join(EX, "tour-t.json"), "utf8"));
const rev = (repo, ref) => execFileSync("git", ["-C", repo, "rev-parse", `${ref}^{commit}`], { encoding: "utf8" }).trim();
const PROV = new Map(M.blocks.map(b => {
  const o = b.block.origin;
  return [b.gid, normalizeProvenance({ ns: b.ns, origin: o, headSha: o && o.type === "git" ? rev(o.repo, o.headRef) : null })];
}));
const inputs = M.links.map(l => ({ from: l.from, to: l.to, ...(l.a !== undefined ? { a: l.a, b: l.b } : {}), label: l.label, origin: l.origin }));
const BLOCKS = M.blocks.map(b => b.gid);
const IX = buildLinkIndex("p", inputs, BLOCKS);
const collection = readCollection(projectInput(M).value, "a", null, [TOUR]).value;
const MEMBERS = collection.members.map(m => m.block);
const REF = { project: "p", collection: "a" };
const viewOf = source => projectReading(collection, source, PROV);
const T = viewOf({ kind: "tour", tour: "t" });
const ctx = (view, over = {}) => ({ ref: REF, members: MEMBERS, provenance: PROV, ...(view ? { view } : {}), ...over });
const id = (from, to, a, b) => linkId(from, to, a === undefined ? null : { a, b });
const places = r => r.steps.map(s => `${s.key}:${s.match}`);

test("Q1 → C1:20–22: the exact step first, then the one that covers it; go is the exact one", () => {
  const r = resolveLink(IX, id("Q1", "C1", 20, 22), "out", ctx(T));
  assert.equal(r.ok, true);
  assert.deepEqual(r.address, { project: "p", collection: "a", block: "C1", range: { a: 20, b: 22 }, expected: PROV.get("C1").value });
  assert.match(r.address.expected.sha, /^[0-9a-f]{40}$/);
  assert.deepEqual([r.status, r.about, r.note], ["in-article", null, null]);
  assert.deepEqual(places(r), ["c-narrow:exact", "c-wide:covers"], "C1 twice in the tour: two places, two captions");
  assert.equal(r.go.key, "c-narrow");
  assert.equal(r.go.step.occurrence, "c-narrow");
});

test("several covering steps and no exact one: a list with titles, nothing chosen; none at all: the look only", () => {
  const r = resolveLink(IX, id("E1", "C1", 21, 21), "out", ctx(T));
  assert.deepEqual(places(r), ["c-wide:covers", "c-narrow:covers"]);
  assert.deepEqual(r.steps.map(s => s.title), ["Оновлення суми", "Межа знижки"]);
  assert.equal(r.go, null, "the reader picks");
  const outside = resolveLink(IX, id("Q1", "C1", 13, 13), "out", ctx(T));
  assert.deepEqual([outside.ok, outside.steps, outside.go], [true, [], null], "line 13 is in no step: the look is still there");
  const all = resolveLink(IX, id("Q1", "C1", 13, 13), "out", ctx(viewOf({ kind: "all" })));
  assert.deepEqual(places(all), ["C1:covers"], "a whole-block member covers any lines");
  assert.equal(all.go.key, "C1");
});

test("incoming: T1 → C1 followed back from C1 opens T1 whole and says which lines of C1 it is about", () => {
  const r = resolveLink(IX, id("T1", "C1", 20, 22), "in", ctx(T));
  assert.deepEqual([r.target, r.address.block, r.address.range, r.about], ["T1", "T1", null, { a: 20, b: 22 }]);
  assert.deepEqual([r.status, r.steps], ["in-collection", []], "T1 is outside the tour");
  const q1 = resolveLink(IX, id("Q1", "C1", 20, 22), "in", ctx(T));
  assert.deepEqual([q1.target, q1.status, places(q1)], ["Q1", "in-article", ["q1:exact"]], "and Q1 is found from C1");
});

test("a see chip resolves like any link; a block outside the Collection says so and is not added", () => {
  const r = resolveLink(IX, id("E1", "R1"), "out", ctx(T));
  assert.equal(r.ok, true);
  assert.equal(r.status, "off-collection");
  assert.match(r.note, /R1 не входить у Collection a/);
  assert.deepEqual(r.address.collection, "a", "the Collection is not switched");
  assert.equal(MEMBERS.includes("R1"), false);
});

test("refusals: a block not in the Project, an origin not resolved, a link that is not there", () => {
  const gone = buildLinkIndex("p", inputs, BLOCKS.filter(g => g !== "T1"));
  assert.deepEqual(resolveLink(gone, id("Q1", "T1", 14, 15), "out", ctx(T)), { ok: false, target: "T1", reason: "missing-block", message: "блока T1 немає в Project p" });
  const noProv = new Map(PROV); noProv.delete("C1");
  assert.equal(resolveLink(IX, id("Q1", "C1", 20, 22), "out", ctx(T, { provenance: noProv })).reason, "provenance-unresolved");
  const bad = new Map(PROV); bad.set("C1", { ok: false, errors: ["the head did not resolve"] });
  assert.match(resolveLink(IX, id("Q1", "C1", 20, 22), "out", ctx(T, { provenance: bad })).message, /did not resolve/);
  assert.equal(resolveLink(IX, "nope", "out", ctx(T)).reason, "missing-block");
});

test("the address keeps the origin of when it was made: another full SHA later is a changed revision, the stamp plays no part", () => {
  const r = resolveLink(IX, id("Q1", "C1", 20, 22), "out", ctx(T));
  const now = PROV.get("C1").value;
  const moved = { ...now, sha: "0123456789abcdef0123456789abcdef01234567" };
  assert.deepEqual(compareProvenance(r.address.expected, now), { ok: true });
  assert.deepEqual(compareProvenance(r.address.expected, moved), { ok: false, reason: "revision" });
  // The resolution does not share the provenance object it was given.
  r.address.expected.sha = "x";
  assert.notEqual(PROV.get("C1").value.sha, "x");
});

test("Block View (no article): no steps, no in-article; an old group's target is found by its position", () => {
  const bv = resolveLink(IX, id("Q1", "C1", 20, 22), "out", ctx(undefined));
  assert.deepEqual([bv.status, bv.steps, bv.go], ["in-collection", [], null]);
  const walk = viewOf({ kind: "tour", tour: "ns/walk" });
  const toCode = resolveLink(IX, id("ns/Q1", "ns/C1", 8, 9), "out", ctx(walk));
  assert.deepEqual(toCode.steps.map(s => [s.key, s.match, s.position, s.step.tour]), [["1", "exact", 0, "ns/walk"]]);
  const toQuestion = resolveLink(IX, id("ns/Q1", "ns/C1", 8, 9), "in", ctx(walk));
  assert.deepEqual(toQuestion.steps.map(s => [s.key, s.match, s.position]), [["1", "exact", 1]], "the group's second target");
});

test("a step whose block was taken off the Collection is no place to go: no steps, and the status says off", () => {
  const without = MEMBERS.filter(g => g !== "C1");
  const st = { placements: Object.fromEntries(without.map(g => [g, { manual: null }])) };
  const c = readCollection(projectInput(M).value, "a", st, [TOUR]).value;
  const view = projectReading(c, { kind: "tour", tour: "t" }, PROV);
  assert.equal(view.items.find(i => i.key === "c-narrow").targets[0].status, "off-collection");
  const r = resolveLink(IX, id("Q1", "C1", 20, 22), "out", ctx(view, { members: without }));
  assert.deepEqual([r.ok, r.status, r.steps, r.go], [true, "off-collection", [], null]);
});
