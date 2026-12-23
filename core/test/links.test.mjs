// The link index of a Project and the two lists of a block (core/state/links.ts buildLinkIndex, linksOf) on the
// synthetic example examples/links: one link per source, target and lines; labels and origins kept; see chips
// in no list; statuses of the other end; backlinks with the lines of this block; no edge from the Tour.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../lib/project.mjs";
import { buildLinkIndex, linkId, linksOf } from "../state/dist/links.js";

const EX = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "examples", "links");
const load = p => {
  const r = loadProject(join(EX, "projects", p, "project.json"), { resolve: false });
  assert.deepEqual(r.errors, []);
  return r.model;
};
/** What PageData.links carries (core/state/links.ts LinkInput), from the model. */
const inputsOf = m => m.links.map(l => ({ from: l.from, to: l.to, ...(l.a !== undefined ? { a: l.a, b: l.b } : {}), label: l.label, origin: l.origin }));
const deepFreeze = o => { if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };
const P = load("p");
const BLOCKS = P.blocks.map(b => b.gid);
const A = P.canvases.find(c => c.id === "a").placements.map(x => (typeof x === "string" ? x : x.block));
const TOUR_T = ["Q1", "C1", "E1"];                             // the blocks tour t shows
const index = () => buildLinkIndex("p", deepFreeze(inputsOf(P)), deepFreeze([...BLOCKS]));
const short = items => items.map(i => `${i.other}${i.lines ? `:${i.lines.a}-${i.lines.b}` : ""} ${i.status}`);

test("refs and text naming the same lines are one link with both origins; other lines are another link", () => {
  const ix = index();
  const same = ix.links[linkId("Q1", "C1", { a: 20, b: 22 })];
  assert.deepEqual([same.labels, same.origins, same.navOnly], [["межа знижки"], ["refs", "inline"], false]);
  assert.deepEqual(ix.outgoing.Q1, ["Q1→C1:20-22", "Q1→T1:14-15", "Q1→C1:13-13"]);
  const { outgoing } = linksOf(ix, "Q1", { members: A, articleBlocks: TOUR_T });
  assert.deepEqual(short(outgoing), ["C1:20-22 in-article", "T1:14-15 in-collection", "C1:13-13 in-article"]);
  assert.equal(outgoing.length, 3, "the duplicate counts once");
});

test("backlinks: in the order of their sources, with the lines of THIS block; found from C1 and from T1", () => {
  const ix = index();
  const c1 = linksOf(ix, "C1", { members: A, articleBlocks: TOUR_T });
  assert.deepEqual(short(c1.incoming), ["Q1:20-22 in-article", "Q1:13-13 in-article", "E1:21-21 in-article", "T1:20-22 in-collection", "N1:8-9 in-collection"]);
  assert.ok(c1.incoming.every(i => i.dir === "in" && i.link.to === "C1"));
  const t1 = linksOf(ix, "T1", { members: A, articleBlocks: TOUR_T });
  assert.deepEqual(short(t1.incoming), ["Q1:14-15 in-article", "R1:14-15 off-collection"], "Q1 is found from T1, which is outside the tour");
  // The order of backlinks follows the Project's blocks, not the order links arrive in.
  const reversed = buildLinkIndex("p", inputsOf(P).reverse(), BLOCKS);
  assert.deepEqual(short(linksOf(reversed, "C1", { members: A, articleBlocks: TOUR_T }).incoming).map(x => x.split(":")[0]), ["Q1", "Q1", "E1", "T1", "N1"]);
});

test("a see chip resolves through the index but is in no list and no count, either way", () => {
  const ix = index();
  const see = ix.links[linkId("E1", "R1", null)];
  assert.deepEqual([see.navOnly, see.origins, see.labels], [true, ["see"], []]);
  assert.ok(ix.outgoing.E1.includes(see.id), "kept for the resolver");
  assert.equal((ix.incoming.R1 ?? []).length, 0);
  const e1 = linksOf(ix, "E1", { members: A });
  assert.deepEqual(short(e1.outgoing), ["C1:21-21 in-collection", "Q1 in-collection"], "no see, and no in-article without an article");
  assert.deepEqual(linksOf(ix, "R1", { members: A }).incoming, []);
});

test("statuses: in the article, in the collection, off it, and a missing end", () => {
  const ix = buildLinkIndex("p", inputsOf(P), BLOCKS.filter(g => g !== "T1"));
  const q1 = linksOf(ix, "Q1", { members: A, articleBlocks: TOUR_T });
  assert.equal(q1.outgoing.find(i => i.other === "T1").status, "missing", "a block no longer in the Project");
  const r1 = linksOf(index(), "R1", { members: A, articleBlocks: TOUR_T });
  assert.deepEqual(short(r1.outgoing), ["T1:14-15 in-collection"]);
  const b = linksOf(index(), "Q1", { members: ["R1", "T1"] });
  assert.deepEqual(short(b.outgoing), ["C1:20-22 off-collection", "T1:14-15 in-collection", "C1:13-13 off-collection"]);
});

test("empty lists; the same local ids of another namespace and another Project stay apart", () => {
  const ix = index();
  assert.deepEqual(linksOf(ix, "L1", { members: A }), { outgoing: [], incoming: [] });
  assert.deepEqual(linksOf(ix, "nowhere", { members: A }), { outgoing: [], incoming: [] });
  assert.deepEqual(short(linksOf(ix, "ns/C1", { members: A }).incoming), ["ns/Q1:8-9 in-collection"]);
  assert.ok(!linksOf(ix, "C1", { members: A }).incoming.some(i => i.other.startsWith("ns/")), "ns/Q1 links ns/C1, not C1");
  const Q = load("q");
  const qx = buildLinkIndex("q", inputsOf(Q), Q.blocks.map(b => b.gid));
  assert.deepEqual(short(linksOf(qx, "C1", { members: ["Q1", "C1"] }).incoming), ["Q1:14-15 in-collection"]);
  assert.equal(qx.links[linkId("Q1", "C1", { a: 20, b: 22 })], undefined, "p's link is not q's");
});

test("no edge comes from the tour or from neighbourhood: only what was written", () => {
  const ix = index();
  // In tour t, q1 is followed by c-wide and e1 follows c-narrow; none of that is a link by itself.
  const all = Object.values(ix.links).map(l => l.id).sort();
  assert.deepEqual(all, inputsOf(P).map(l => linkId(l.from, l.to, l.a !== undefined ? { a: l.a, b: l.b } : null)).filter((x, i, xs) => xs.indexOf(x) === i).sort());
  assert.equal(ix.links[linkId("Q1", "E1", null)], undefined);
});

test("the input is not changed, and the index shares no arrays with it", () => {
  const inputs = inputsOf(P);
  const before = JSON.stringify(inputs);
  const blocks = [...BLOCKS];
  const ix = buildLinkIndex("p", inputs, blocks);
  assert.equal(JSON.stringify(inputs), before);
  blocks.push("Z9");
  assert.equal(ix.blocks.includes("Z9"), false);
  assert.doesNotThrow(() => buildLinkIndex("p", deepFreeze(inputsOf(P)), deepFreeze([...BLOCKS])));
  const lists = linksOf(ix, "Q1", { members: A });
  lists.outgoing[0].lines.a = 999;
  assert.equal(ix.links["Q1→C1:20-22"].range.a, 20, "a list item's lines are a copy");
});
