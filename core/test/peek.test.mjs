// The temporary looks of one pane (core/state/links.ts reducePeek, parsePeekState) on examples/links: both modes,
// closing a middle card, a new choice in an ancestor, the active link again, a cycle, independent occurrences
// (C1 twice), reconcile after the Tour or the Collection changed (idempotent), and a damaged kept state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../lib/project.mjs";
import { normalizeProvenance } from "../state/dist/reading.js";
import { projectInput, readCollection } from "../state/dist/collection.js";
import { projectReading } from "../state/dist/sequence.js";
import { buildLinkIndex, emptyPeek, linkId, parsePeekState, reducePeek } from "../state/dist/links.js";

const EX = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "examples", "links");
const M = loadProject(join(EX, "projects", "p", "project.json"), { resolve: true }).model;
const TOUR = JSON.parse(readFileSync(join(EX, "tour-t.json"), "utf8"));
const rev = (repo, ref) => execFileSync("git", ["-C", repo, "rev-parse", `${ref}^{commit}`], { encoding: "utf8" }).trim();
const PROV = new Map(M.blocks.map(b => {
  const o = b.block.origin;
  return [b.gid, normalizeProvenance({ ns: b.ns, origin: o, headSha: o && o.type === "git" ? rev(o.repo, o.headRef) : null })];
}));
const INPUTS = M.links.map(l => ({ from: l.from, to: l.to, ...(l.a !== undefined ? { a: l.a, b: l.b } : {}), label: l.label, origin: l.origin }));
const BLOCKS = M.blocks.map(b => b.gid);
const IX = buildLinkIndex("p", INPUTS, BLOCKS);
const REF = { project: "p", collection: "a" };
const T = { kind: "tour", tour: "t" };
const deepFreeze = o => { if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };
const ctxFor = (tour = TOUR, placements = null, index = IX) => {
  const st = placements ? { placements: Object.fromEntries(placements.map(g => [g, { manual: null }])) } : null;
  const c = readCollection(projectInput(M).value, "a", st, [tour]).value;
  return { index, ref: REF, members: c.members.map(m => m.block), provenance: PROV, view: projectReading(c, T, PROV) };
};
const CTX = ctxFor();
const id = (from, to, a, b) => linkId(from, to, a === undefined ? null : { a, b });
const Q1C1 = id("Q1", "C1", 20, 22), C1E1 = id("C1", "E1"), E1Q1 = id("E1", "Q1"), Q1T1 = id("Q1", "T1", 14, 15), E1C1 = id("E1", "C1", 21, 21);
const q1 = { key: "q1", position: null };
/** Apply actions one by one; every state is frozen, so a reducer that changes its input throws. */
const run = (state, ...actions) => actions.reduce((s, a) => deepFreeze(reducePeek(s, a, CTX)), deepFreeze(state));
const open = (root, from, link, dir = "out") => ({ kind: "open", root, from, link, dir });
/** The chain under one occurrence: each card's shown target (and its Back depth). */
const chain = (s, rk = "q1") => {
  const out = [];
  for (let at = s.roots[rk] ?? null; at !== null; at = s.slots[at].child) {
    const slot = s.slots[at];
    out.push(`${slot.path.at(-1).resolution.target}${slot.path.length > 1 ? `(${slot.path.length})` : ""}`);
  }
  return out;
};
const rootOf = s => s.roots.q1;

test("append: Q1 → C1 → E1 opens one card under another, flat; closing the middle card removes what is below", () => {
  let s = run(emptyPeek(REF, T), open(q1, null, Q1C1));
  s = run(s, open(q1, rootOf(s), C1E1));
  assert.deepEqual(chain(s), ["C1", "E1"]);
  assert.ok(Object.values(s.slots).every(x => x.path.length === 1), "no card holds another");
  assert.deepEqual(s.slots[rootOf(s)].path[0].resolution.address.range, { a: 20, b: 22 });
  const middle = rootOf(s);
  assert.deepEqual(chain(run(s, { kind: "close", slot: middle })), []);
  const e1 = s.slots[middle].child;
  assert.deepEqual(chain(run(s, { kind: "close", slot: e1 })), ["C1"]);
});

test("replace: E1 takes C1's place and Back brings C1 back; the mode applies from the next link", () => {
  let s = run(emptyPeek(REF, T, "replace"), open(q1, null, Q1C1));
  s = run(s, open(q1, rootOf(s), C1E1));
  assert.deepEqual(chain(s), ["E1(2)"]);
  s = run(s, { kind: "back", slot: rootOf(s) });
  assert.deepEqual(chain(s), ["C1"]);
  assert.deepEqual(chain(run(s, { kind: "back", slot: rootOf(s) })), ["C1"], "nothing before the first look");
  // Switch to append: what is open stays; the next link opens below.
  s = run(s, { kind: "mode", mode: "append" }, open(q1, rootOf(s), C1E1));
  assert.deepEqual(chain(s), ["C1", "E1"]);
  // Back to replace: a link followed in the first card takes its place, and the card that was below it goes.
  s = run(s, { kind: "mode", mode: "replace" }, open(q1, rootOf(s), C1E1));
  assert.deepEqual(chain(s), ["E1(2)"]);
  assert.equal(Object.keys(s.slots).length, 1);
});

test("the same active link again closes its card; another link in an ancestor replaces its tail", () => {
  let s = run(emptyPeek(REF, T), open(q1, null, Q1C1));
  s = run(s, open(q1, rootOf(s), C1E1));
  // Another link under the article item: the whole chain is replaced.
  const other = run(s, open(q1, null, Q1T1));
  assert.deepEqual(chain(other), ["T1"]);
  assert.equal(Object.keys(other.slots).length, 1, "the old cards are gone, not hidden");
  // The same link under the article item: closed.
  assert.deepEqual(chain(run(s, open(q1, null, Q1C1))), []);
  // Inside a card, the same active link closes the card below; another replaces it.
  assert.deepEqual(chain(run(s, open(q1, rootOf(s), C1E1))), ["C1"]);
});

test("a cycle is marked where the target is already shown above, never expanded by itself", () => {
  let s = run(emptyPeek(REF, T), open(q1, null, Q1C1));
  s = run(s, open(q1, rootOf(s), C1E1));
  const e1 = s.slots[rootOf(s)].child;
  s = run(s, open(q1, e1, E1Q1));                                // E1 → Q1: Q1 is the article item itself
  const back = s.slots[s.slots[e1].child].path[0];
  assert.deepEqual([back.resolution.target, back.cycle], ["Q1", { slot: "", index: -1 }]);
  const again = run(s, { kind: "close", slot: s.slots[e1].child }, open(q1, e1, E1C1));   // E1 → C1:21: C1 is the card above
  assert.deepEqual(again.slots[again.slots[e1].child].path[0].cycle, { slot: rootOf(s), index: 0 });
  assert.equal(Object.keys(again.slots).length, 3, "one card for the repeat, nothing opened by itself");
});

test("C1 twice in the tour: c-wide and c-narrow keep independent looks", () => {
  const wide = { key: "c-wide", position: null }, narrow = { key: "c-narrow", position: null };
  let s = run(emptyPeek(REF, T), open(wide, null, C1E1), open(narrow, null, C1E1));
  s = run(s, open(narrow, s.roots["c-narrow"], E1Q1));
  assert.deepEqual([chain(s, "c-wide"), chain(s, "c-narrow")], [["E1"], ["E1", "Q1"]]);
  const closed = run(s, { kind: "close", slot: s.roots["c-narrow"] });
  assert.deepEqual([chain(closed, "c-wide"), chain(closed, "c-narrow")], [["E1"], []], "closing one leaves the other");
});

test("reconcile: a vanished occurrence loses only its own looks; a vanished target is marked; twice changes nothing", () => {
  const wide = { key: "c-wide", position: null };
  let s = run(emptyPeek(REF, T), open(q1, null, Q1T1), open(wide, null, C1E1));
  s = run(s, open(q1, rootOf(s), id("T1", "C1", 20, 22)));
  // The tour loses c-wide, and T1 is no longer a block of the Project.
  const tour = { ...TOUR, steps: TOUR.steps.filter(x => x.occurrence !== "c-wide") };
  const ctx = ctxFor(tour, null, buildLinkIndex("p", INPUTS, BLOCKS.filter(g => g !== "T1")));
  const once = reducePeek(deepFreeze(s), { kind: "reconcile" }, ctx);
  assert.deepEqual([chain(once, "c-wide"), chain(once, "q1")], [[], ["T1", "C1"]], "q1 keeps its chain");
  const t1 = once.slots[once.roots.q1].path[0].resolution;
  assert.deepEqual([t1.ok, t1.reason], [false, "missing-block"], "marked, not dropped");
  assert.deepEqual(reducePeek(deepFreeze(once), { kind: "reconcile" }, ctx), once, "idempotent");
  // No article data (an error answer): nothing is dropped.
  assert.deepEqual(reducePeek(s, { kind: "reconcile" }, { ...CTX, view: { state: "error", ref: REF, source: T, message: "x" } }), s);
});

test("reconcile keeps the origin an address expected when it was opened, while its status follows the Collection", () => {
  const s = run(emptyPeek(REF, T), open(q1, null, Q1C1));
  const moved = new Map(PROV);
  moved.set("C1", { ok: true, value: { ...PROV.get("C1").value, sha: "0123456789abcdef0123456789abcdef01234567" } });
  const ctx = { ...ctxFor(TOUR, BLOCKS.filter(g => g !== "C1" && g !== "R1" && !g.startsWith("ns/"))), provenance: moved };
  const r = reducePeek(s, { kind: "reconcile" }, ctx).slots[rootOf(s)].path[0].resolution;
  assert.equal(r.address.expected.sha, PROV.get("C1").value.sha, "the old expectation, so the new SHA reads as changed");
  assert.equal(r.status, "off-collection", "C1 was taken off the Collection");
});

test("an old group: the chain hangs on the target's position; after the review is renumbered it is dropped", () => {
  const walkSrc = { kind: "tour", tour: "ns/walk" };
  const c = readCollection(projectInput(M).value, "a", null, [TOUR]).value;
  const ctx = { ...CTX, view: projectReading(c, walkSrc, PROV) };
  const root = { key: "1", position: 0 };
  const s = reducePeek(emptyPeek(REF, walkSrc), open(root, null, id("ns/Q1", "ns/C1", 8, 9), "in"), ctx);
  assert.equal(s.roots["1#0"] !== undefined, true);
  assert.equal(s.slots[s.roots["1#0"]].path[0].resolution.target, "ns/Q1", "the backlink of ns/C1 leads to ns/Q1");
  assert.deepEqual(reducePeek(s, { kind: "reconcile" }, ctx), s, "the same group: kept");
  // Renumbered: position 0 of step 1 is now ns/Q1, not ns/C1 the look was opened from.
  const input = projectInput(M).value;
  const swapped = { ...input, imported: input.imported.map(t => ({ ...t, steps: t.steps.map(st => ({ ...st, focus: [...st.focus].reverse() })) })) };
  const ctx2 = { ...ctx, view: projectReading(readCollection(swapped, "a", null, [TOUR]).value, walkSrc, PROV) };
  assert.deepEqual(reducePeek(s, { kind: "reconcile" }, ctx2).roots, {});
});

test("parsePeekState: a kept state comes back; a damaged or inconsistent one is none, and nothing throws", () => {
  let s = run(emptyPeek(REF, T), open(q1, null, Q1C1));
  s = run(s, open(q1, rootOf(s), C1E1));
  const kept = JSON.parse(JSON.stringify(s));
  assert.deepEqual(parsePeekState(kept), s);
  const r = rootOf(s), child = s.slots[r].child;
  const broken = [
    null, "x", { ...kept, v: 2 }, { ...kept, mode: "tabs" }, { ...kept, roots: { q1: "nope" } },
    { ...kept, next: 1 },
    { ...kept, slots: { ...kept.slots, [child]: { ...kept.slots[child], parent: "s99" } } },
    { ...kept, slots: { ...kept.slots, [r]: { ...kept.slots[r], path: [] } } },
    { ...kept, slots: { ...kept.slots, [r]: { ...kept.slots[r], path: [{ ...kept.slots[r].path[0], resolution: { ...kept.slots[r].path[0].resolution, address: { ...kept.slots[r].path[0].resolution.address, expected: { namespace: "", sourceId: "main", path: "x", sha: "abc1234" } } } }] } } },
  ];
  for (const b of broken) assert.equal(parsePeekState(b), null, JSON.stringify(b)?.slice(0, 80));
  const loop = JSON.parse(JSON.stringify(kept));
  loop.slots[r].parent = child; loop.slots[child].child = r;
  assert.equal(parsePeekState(loop), null, "a loop");
});
