// The shared reading contract (core/state/reading.ts): the origin an address expects, the saved state of a
// Sequential view, and the synthetic example examples/reading (projects p and q, collections a and b, tour t,
// the imported review ns with a group step).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../lib/project.mjs";
import { normalizeProvenance, compareProvenance, parseSequentialState, sameGroup, SHA_RE } from "../state/dist/reading.js";
import { projectInput, readCollection, validateTour } from "../state/dist/collection.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EX = join(ROOT, "examples", "reading");
const FIXTURE = join(ROOT, "examples", "fixture", "repo");

const revParse = (repo, ref) => execFileSync("git", ["-C", repo, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { encoding: "utf8" }).trim();
const load = (p, opts = { resolve: false }) => {
  const r = loadProject(join(EX, "projects", p, "project.json"), opts);
  assert.deepEqual(r.errors, [], `${p} loads`);
  return r.model;
};
/** The provenance of every block, the git head resolved with rev-parse only (no code is read). */
const provenanceOf = model => Object.fromEntries(model.blocks.map(b => {
  const o = b.block.origin;
  const headSha = o && o.type === "git" ? revParse(o.repo, o.headRef) : null;
  const r = normalizeProvenance({ ns: b.ns, origin: o, headSha });
  assert.equal(r.ok, true, JSON.stringify(r));
  return [b.gid, r.value];
}));

test("normalizeProvenance: a git block gets the full SHA of its head without any code being read", () => {
  const model = load("p");
  const prov = provenanceOf(model);
  const v2 = revParse(FIXTURE, "v2");
  assert.match(v2, SHA_RE);
  assert.deepEqual(prov.C1, { namespace: "", sourceId: "main", path: "shop/pricing.py", sha: v2 });
  assert.deepEqual(prov["ns/C1"], { namespace: "ns", sourceId: "main", path: "shop/pricing.py", sha: v2 }, "the same file in another namespace");
  assert.deepEqual(prov.E1, { namespace: "", sourceId: null, path: "", sha: null }, "an explanation has no source and no revision");
  assert.deepEqual(prov.N1, { namespace: "", sourceId: null, path: "", sha: null });
  for (const b of model.blocks) assert.equal(b.block.segments, undefined, `${b.gid}: no code was read`);
  // Same file, another namespace: never the same origin.
  assert.deepEqual(compareProvenance(prov.C1, prov["ns/C1"]), { ok: false, reason: "namespace" });
});

test("normalizeProvenance: no full SHA, no guess — a short stamp, an unresolved head or a broken origin is an error", () => {
  const git = { type: "git", source: "main", path: "a.py", headRef: "v2" };
  const full = "0123456789abcdef0123456789abcdef01234567";
  assert.equal(normalizeProvenance({ ns: "", origin: git, headSha: full }).ok, true);
  for (const headSha of [undefined, null, "", full.slice(0, 7), full.toUpperCase(), `${full}0`]) {
    const r = normalizeProvenance({ ns: "", origin: git, headSha });
    assert.equal(r.ok, false, String(headSha));
    assert.match(r.errors[0], /full commit/);
  }
  assert.equal(normalizeProvenance({ ns: "", origin: { type: "git", source: "main", path: "" }, headSha: full }).ok, false, "a git origin needs a path");
  assert.equal(normalizeProvenance({ ns: "", origin: { type: "git", path: "a.py" }, headSha: full }).ok, false, "and its source");
  assert.equal(normalizeProvenance({ ns: "", origin: { type: "svn", path: "a.py" } }).ok, false);
  assert.equal(normalizeProvenance({ ns: "", origin: "git" }).ok, false);
  // A folder and inline text: no revision, sha null even when a SHA is offered.
  assert.deepEqual(normalizeProvenance({ ns: "x", origin: { type: "dir", source: "work", dir: "/d", path: "b.txt" }, headSha: full }),
    { ok: true, value: { namespace: "x", sourceId: "work", path: "b.txt", sha: null } });
  assert.deepEqual(normalizeProvenance({ ns: "", origin: { type: "inline" } }), { ok: true, value: { namespace: "", sourceId: null, path: "", sha: null } });
});

test("same gid, same lines, same stamp, another full SHA: the revision differs, nothing is matched by name", t => {
  const base = mkdtempSync(join(tmpdir(), "canvas-reading-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const repo = join(base, "repo");
  mkdirSync(repo);
  const env = { ...process.env, GIT_AUTHOR_NAME: "F", GIT_AUTHOR_EMAIL: "f@example.invalid", GIT_COMMITTER_NAME: "F", GIT_COMMITTER_EMAIL: "f@example.invalid", GIT_AUTHOR_DATE: "2026-12-01T10:00:00Z", GIT_COMMITTER_DATE: "2026-12-01T10:00:00Z" };
  const g = (...a) => execFileSync("git", ["-C", repo, "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...a], { env, encoding: "utf8" });
  g("init", "-q");
  writeFileSync(join(repo, "a.py"), "one\ntwo\nthree\n");
  g("add", "-A"); g("commit", "-q", "-m", "first"); g("tag", "r1");
  g("commit", "-q", "--allow-empty", "-m", "second, the file unchanged"); g("tag", "r2");
  const project = head => {
    const dir = join(base, head);
    mkdirSync(dir);
    writeFileSync(join(dir, "project.json"), JSON.stringify({
      format: "canvas-project/1", id: "p", title: "p", sources: { main: { repo, head } },
      blocks: [{ id: "C1", kind: "code", path: "a.py", lines: [[1, 3]], stamp: "rev-1" }],
      canvases: [{ id: "a", title: "a", placements: ["C1"] }],
    }));
    const r = loadProject(join(dir, "project.json"), { resolve: true });   // resolved: the lines are read here
    assert.deepEqual(r.errors, []);
    return r.model;
  };
  const before = project("r1"), after = project("r2");
  const lines = m => m.blocks[0].block.segments.flatMap(s => s.lines.map(l => [l.n, l.text]));
  assert.deepEqual(lines(before), lines(after), "the same lines");
  assert.equal(before.blocks[0].block.stamp, after.blocks[0].block.stamp, "the same stamp");
  const [x, y] = [before, after].map(m => provenanceOf(m).C1);
  assert.notEqual(x.sha, y.sha);
  // From a resolved model (what render.mjs has): the origin's own confirmed sha, the same answer.
  for (const [m, want] of [[before, x], [after, y]]) {
    assert.deepEqual(normalizeProvenance({ ns: m.blocks[0].ns, origin: m.blocks[0].block.origin }), { ok: true, value: want });
  }
  assert.deepEqual(compareProvenance(x, y), { ok: false, reason: "revision" });
  assert.deepEqual(compareProvenance(x, x), { ok: true });
  // Without git the revision is not checked; the path still is.
  const dir = { namespace: "", sourceId: "work", path: "a.py", sha: null };
  assert.deepEqual(compareProvenance(dir, { ...dir }), { ok: true });
  assert.deepEqual(compareProvenance(dir, { ...dir, path: "b.py" }), { ok: false, reason: "path" });
  assert.deepEqual(compareProvenance(x, { ...x, sourceId: "other" }), { ok: false, reason: "source" });
});

const STATE = {
  v: 1, ref: { project: "p", collection: "a" }, source: { kind: "tour", tour: "ns/walk" },
  key: "2", offset: -14.5, order: ["1", "2"],
  group: { targets: [{ block: "ns/C1", range: { a: 12, b: 13 } }, { block: "ns/C2", range: { a: 14, b: 15 } }] },
};

test("parseSequentialState: a saved state comes back as it was; a damaged one reads as none and never throws", () => {
  assert.deepEqual(parseSequentialState(JSON.parse(JSON.stringify(STATE))), STATE);
  assert.deepEqual(parseSequentialState({ ...STATE, source: { kind: "all" }, key: "C1", order: ["C1", "E1"], group: null }),
    { ...STATE, source: { kind: "all" }, key: "C1", order: ["C1", "E1"], group: null });
  assert.equal(parseSequentialState({ ...STATE, group: undefined }).group, null);
  const broken = [
    undefined, null, "x", [], { ...STATE, v: 2 }, { ...STATE, ref: { project: "p" } }, { ...STATE, source: { kind: "tour" } },
    { ...STATE, source: { kind: "map" } }, { ...STATE, key: 3 }, { ...STATE, key: "" }, { ...STATE, offset: NaN },
    { ...STATE, offset: "0" }, { ...STATE, order: "1,2" }, { ...STATE, order: [1] },
    { ...STATE, group: { targets: [{ block: "ns/C1", range: { a: 5, b: 2 } }] } }, { ...STATE, group: { targets: [{ range: null }] } },
  ];
  for (const raw of broken) assert.equal(parseSequentialState(raw), null, JSON.stringify(raw));
});

test("sameGroup: the same targets in the same order with the same lines; anything else is another group", () => {
  const g = STATE.group;
  assert.equal(sameGroup(g, JSON.parse(JSON.stringify(g))), true);
  assert.equal(sameGroup(g, { targets: [...g.targets].reverse() }), false, "order matters");
  assert.equal(sameGroup(g, { targets: [g.targets[0], { ...g.targets[1], range: { a: 14, b: 16 } }] }), false);
  assert.equal(sameGroup(g, { targets: [g.targets[0], { ...g.targets[1], range: null }] }), false);
  assert.equal(sameGroup(g, { targets: [g.targets[0]] }), false);
});

test("the example: collection a of p, tour t (C1 twice), the old group with a target outside a, and q with its own C1", () => {
  const p = projectInput(load("p", { resolve: true }));
  assert.equal(p.ok, true, JSON.stringify(p));
  const tour = validateTour(p.value, "a", null, JSON.parse(readFileSync(join(EX, "tour-t.json"), "utf8")));
  assert.equal(tour.ok, true, JSON.stringify(tour));
  const a = readCollection(p.value, "a", null, [tour.value]);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.deepEqual(a.value.members.map(m => m.block), ["C1", "E1", "ns/C1", "N1"]);
  assert.deepEqual(a.value.tours[0].steps.map(s => [s.address.occurrence, s.target.block, s.target.range]),
    [["intro", "C1", { a: 8, b: 23 }], ["why", "E1", null], ["risk", "C1", { a: 20, b: 23 }]]);
  const walk = a.value.routes.find(r => r.id === "ns/walk");
  assert.deepEqual(walk.steps[1].targets.map(x => [x.block, x.status]), [["ns/C1", "on"], ["ns/C2", "off-collection"]]);
  assert.equal(walk.steps[1].note, "C2 не входить у Collection A");
  const b = readCollection(p.value, "b", null);
  assert.deepEqual(b.value.members.map(m => m.block), ["C2", "ns/C2", "C1"]);
  // q: the same block id and the same collection id, another project and another file.
  const q = projectInput(load("q", { resolve: true }));
  const qa = readCollection(q.value, "a", null);
  assert.deepEqual([qa.value.project, qa.value.collection, qa.value.members.map(m => m.block)], ["q", "a", ["C1"]]);
  const [pc1, qc1] = [provenanceOf(load("p")).C1, provenanceOf(load("q")).C1];
  assert.deepEqual(compareProvenance(pc1, qc1), { ok: false, reason: "path" });
});

test("BlockAddress.expected is required: the published declaration has no null and no optional mark", () => {
  const dts = readFileSync(join(ROOT, "core", "state", "dist", "reading.d.ts"), "utf8");
  const decl = dts.slice(dts.indexOf("export interface BlockAddress"), dts.indexOf("}", dts.indexOf("export interface BlockAddress")));
  assert.match(decl, /\n\s*expected: Provenance;/);
});
