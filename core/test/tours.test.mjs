// Tours of a Collection in the state and on disk (step 2a): canvas-state/2 only while a canvas has tours, a
// canvas without tours written as canvas-state/1 byte for byte as before, and snapshot.tours always a list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { applyCommand, canvasKey, seed, snapshot } from "../state/dist/commands.js";
import { CANVAS_FILE_FORMAT, CANVAS_FILE_FORMAT_TOURS, decodeCanvasFile, encodeCanvasFile } from "../persist/dist/format.js";
import { openProjects } from "../persist/node.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BLOCKS = new Set(["T1", "T2", "T3", "ns/C1"]);
const CAT = { sets: { p: [...BLOCKS] } };
const fresh = () => seed([{ id: "p", title: "P", set: "p", canvases: [
  { id: "a", title: "A", placements: [{ block: "T1" }, { block: "T2", x: 10, y: 20 }, { block: "ns/C1" }] },
  { id: "b", title: "B", placements: [{ block: "T1", x: 1, y: 2 }] },
] }]);
const TOUR = { id: "walk", title: "Прогулянка", steps: [
  { occurrence: "one", block: "T1", caption: "Спершу тут." },
  { occurrence: "two", block: "ns/C1", range: [3, 5], caption: "Потім рядки.", title: "Код" },
  { occurrence: "again", block: "T1", caption: "І знову тут, з іншим коментарем." },
] };
const withTours = (c, tours) => ({ ...c, tours });

// Frozen pre-tour reader for compatibility tests in source archives.
function oldFormat() { return import("./fixtures/canvas-v1.mjs"); }

let seq = 0;
const apply = (s, kind, canvas, extra) => {
  const r = applyCommand(s, { kind, id: `x${++seq}`, project: "p", canvas, ...extra }, CAT);
  assert.equal(r.result.ok, true, JSON.stringify(r.result));
  return r.state;
};

test("a canvas without tours is written as canvas-state/1, byte for byte as before tours existed", async t => {
  const old = await oldFormat(t);
  let s = fresh();
  s = apply(s, "move", "a", { block: "T2", expect: { x: 10, y: 20 }, to: { x: 300, y: 40 } });
  s = apply(s, "pin.add", "a", { pin: { id: "k1", x: 1, y: 2, note: "тут" } });
  s = apply(s, "unplace", "a", { block: "T1" });
  const done = [{ id: "x1", seq: 4, fp: "f", result: { ok: true, kind: "move", id: "x1", canvas: "p~a", rev: 1, block: "T2", placement: { manual: { x: 300, y: 40 } } } }];
  for (const [key, order, d] of [["p~a", null, done], ["p~a", 3, []], ["p~b", null, []]]) {
    const c = s.canvases[key];
    const now = encodeCanvasFile("a", c, order, d);
    assert.equal(now, old.encodeCanvasFile("a", c, order, d));
    assert.equal(JSON.parse(now).format, CANVAS_FILE_FORMAT);
    assert.equal(encodeCanvasFile("a", withTours(c, []), order, d), now, "an empty tour list is no tours");
  }
});

test("a canvas with tours is canvas-state/2 and reads back the same; the old reader refuses it openly", async t => {
  const c = withTours(fresh().canvases["p~a"], [TOUR]);
  const text = encodeCanvasFile("a", c, null, []);
  const raw = JSON.parse(text);
  assert.equal(raw.format, CANVAS_FILE_FORMAT_TOURS);
  assert.deepEqual(Object.keys(raw), ["format", "id", "title", "rev", "placements", "pins", "remembered", "imported", "tours", "done"]);
  const back = decodeCanvasFile(text, "f", "a", BLOCKS);
  assert.ok(back.ok, JSON.stringify(back));
  assert.deepEqual(back.value.state, c);
  assert.equal(encodeCanvasFile("a", back.value.state, null, []), text, "a second write is the same bytes");
  const old = await oldFormat(t);
  const refused = old.decodeCanvasFile(text, "f", "a", BLOCKS);
  assert.equal(refused.ok, false);
  assert.match(refused.errors.join("\n"), /format: expected "canvas-state\/1", got "canvas-state\/2"/);
});

test("the canvas file decoder refuses tours in /1, /2 without tours, unknown blocks, duplicates and bad shapes", () => {
  const base = JSON.parse(encodeCanvasFile("a", withTours(fresh().canvases["p~a"], [TOUR]), null, []));
  const bad = (mut, re) => {
    const raw = structuredClone(base); mut(raw);
    const d = decodeCanvasFile(JSON.stringify(raw), "f", "a", BLOCKS);
    assert.equal(d.ok, false, re.source);
    assert.match(d.errors.join("\n"), re);
  };
  bad(r => { r.format = CANVAS_FILE_FORMAT; }, /unknown field "tours"/);
  bad(r => { delete r.tours; }, /tours: must be a non-empty list/);
  bad(r => { r.tours = []; }, /tours: must be a non-empty list \(a canvas without tours is "canvas-state\/1"\)/);
  bad(r => { r.format = "canvas-state/3"; }, /expected "canvas-state\/1" or "canvas-state\/2"/);
  bad(r => { r.tours[0].steps[1].block = "ns/C9"; }, /tours\[0\]\.steps\[1\]\.block: "ns\/C9" is not a block of this project/);
  bad(r => { r.tours[0].steps[2].occurrence = "one"; }, /occurrence one is already used by step 0/);
  bad(r => { r.tours.push(structuredClone(r.tours[0])); }, /duplicate tour walk/);
  bad(r => { r.tours[0].steps = []; }, /steps must be a non-empty list/);
  bad(r => { r.tours[0].steps[1].range = [5, 3]; }, /range ends before it starts/);
  bad(r => { r.tours[0].id = "__proto__"; }, /id must match/);
  bad(r => { r.tours[0].steps[0].extra = 1; }, /unknown field "extra"/);
  bad(r => { r.tours[0].steps[0].caption = ""; }, /caption is required/);
});

test("snapshot.tours is always a list: seed, a new canvas, state stored before tours, files and inline canvases", t => {
  const s = fresh();
  assert.deepEqual(snapshot(s, "p~a").tours, []);
  const c = applyCommand({ ...s, projects: [{ ...s.projects[0] }] }, { kind: "canvas.create", id: "c1", project: "p", title: "New" }, CAT);
  assert.deepEqual(snapshot(c.state, canvasKey("p", "new")).tours, []);
  // A browser's stored state from before tours: its canvases have no "tours".
  const stored = structuredClone(s);
  for (const k of Object.keys(stored.canvases)) delete stored.canvases[k].tours;
  assert.deepEqual(snapshot(stored, "p~a").tours, []);
  const moved = applyCommand(stored, { kind: "move", id: "m1", project: "p", canvas: "a", block: "T2", expect: { x: 10, y: 20 }, to: { x: 0, y: 0 } }, CAT);
  assert.deepEqual(moved.result.ok && snapshot(moved.state, "p~a").tours, []);
  // On disk: an inline canvas and a canvas-state/1 file.
  const root = mkdtempSync(join(tmpdir(), "canvas-tours-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "alpha", "canvases"), { recursive: true });
  writeFileSync(join(root, "alpha", "project.json"), JSON.stringify({ format: "canvas-project/1", id: "alpha", title: "Alpha",
    blocks: [{ id: "T1", kind: "text", title: "one", content: "a" }],
    canvases: [{ id: "main", title: "Main", placements: ["T1"] }, { id: "side", title: "Side", placements: [] }] }));
  writeFileSync(join(root, "alpha", "canvases", "side.json"), JSON.stringify({ format: "canvas-state/1", id: "side", title: "Side", rev: 2, placements: ["T1"], pins: [], remembered: {}, imported: false, done: [] }));
  const st = openProjects(root);
  assert.deepEqual(st.problems, []);
  assert.deepEqual(st.getSnapshot("alpha", "main").tours, []);
  assert.deepEqual(st.getSnapshot("alpha", "side").tours, []);
});

// ---------- the five tour commands ----------

import * as kernel from "../state/dist/commands.js";
import { createLocalStoreWith, createProjectLocalStoreWith } from "../frontend/dist/pure/store.js";
import { validateCommand } from "../state/dist/commands.js";

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
// ns/C1 shows lines 1–10 and 20–30; T1, T2, T3 show no lines.
const LINES = { sets: CAT.sets, lines: { p: { "ns/C1": [...range(1, 10), ...range(20, 30)] } } };
const cmd = (kind, id, canvas, extra) => ({ kind, id, project: "p", canvas, ...extra });
const run = (s, c, cat = LINES) => {
  const v = validateCommand(c);
  assert.ok(v.ok, v.message);
  return applyCommand(s, v.cmd, cat);
};
const okRun = (s, c, cat) => { const r = run(s, c, cat); assert.equal(r.result.ok, true, JSON.stringify(r.result)); return r; };
const refused = (s, c, reason, re, cat) => {
  const r = run(s, c, cat);
  assert.equal(r.result.ok, false, JSON.stringify(c));
  assert.equal(r.result.reason, reason, r.result.message);
  if (re) assert.match(r.result.message, re);
  // A refusal is recorded (a retry gets the same answer), but no canvas changes.
  for (const k of Object.keys(s.canvases)) assert.deepEqual(snapshot(r.state, k), snapshot(s, k), "a refusal changes no canvas");
  return r.result;
};
const T = structuredClone(TOUR);
const withTour = () => okRun(fresh(), cmd("tour.create", "c-1", "a", { tour: T })).state;
const tourOf = (s, id = "walk", c = "p~a") => snapshot(s, c).tours.find(t => t.id === id);
const stepOf = (s, occ) => tourOf(s).steps.find(x => x.occurrence === occ);

test("tour.create: the tour is in the snapshot, rev +1; a retry answers the same; another payload with the id is refused", () => {
  const s0 = fresh();
  const r = okRun(s0, cmd("tour.create", "c-1", "a", { tour: T }));
  assert.equal(r.result.rev, 1);
  assert.deepEqual(r.result.tour, T);
  assert.deepEqual(snapshot(r.state, "p~a").tours, [T]);
  assert.deepEqual(snapshot(r.state, "p~b"), snapshot(s0, "p~b"), "the other canvas is untouched");
  const again = run(r.state, cmd("tour.create", "c-1", "a", { tour: T }));
  assert.deepEqual(again.result, r.result);
  assert.equal(again.state, r.state);
  const other = run(r.state, cmd("tour.create", "c-1", "a", { tour: { ...T, title: "Інша" } }));
  assert.equal(other.result.reason, "id-reused");
});

test("tour.create refusals: a duplicate tour, a block outside the project or the canvas, lines not fully shown", () => {
  const s = withTour();
  refused(s, cmd("tour.create", "c-2", "a", { tour: T }), "duplicate-tour");
  const one = st => ({ id: "t2", title: "T2", steps: [{ occurrence: "x", caption: "c", ...st }] });
  refused(s, cmd("tour.create", "c-3", "a", { tour: one({ block: "Z9" }) }), "unknown-block", /Z9 is not a block of project p/);
  refused(s, cmd("tour.create", "c-4", "b", { tour: one({ block: "T2" }) }), "not-placed", /T2 is not on canvas p~b/);
  refused(s, cmd("tour.create", "c-5", "a", { tour: one({ block: "ns/C1", range: [9, 21] }) }), "bad-lines", /lines 11, 12, 13, 14, 15, 16, 17, 18, 19 not shown/);
  refused(s, cmd("tour.create", "c-6", "a", { tour: one({ block: "T1", range: [1, 1] }) }), "bad-lines", /lines of T1 are not available/);
  okRun(s, cmd("tour.create", "c-7", "a", { tour: one({ block: "ns/C1", range: [20, 30] }) }));
});

test("without line data (a LocalStore, or code that could not be read) a range is refused; steps without ranges work", () => {
  const noLines = { sets: CAT.sets };
  refused(fresh(), cmd("tour.create", "c-1", "a", { tour: T }), "bad-lines", /lines of ns\/C1 are not available/, noLines);
  const plain = { ...T, steps: T.steps.map(({ range: _, ...s }) => s) };
  okRun(fresh(), cmd("tour.create", "c-2", "a", { tour: plain }), noLines);
  // The same through a LocalStore, the store of the built pages.
  const store = createProjectLocalStoreWith(kernel, { id: "p", title: "P", canvases: [{ id: "a", title: "A", placements: [{ block: "ns/C1" }] }] }, ["ns/C1"]);
  const port = store.forCanvas("p", "a");
  return Promise.all([
    port.send(cmd("tour.create", "l-1", "a", { tour: { id: "t", title: "T", steps: [{ occurrence: "x", block: "ns/C1", range: [1, 2], caption: "c" }] } })),
    port.send(cmd("tour.create", "l-2", "a", { tour: { id: "t", title: "T", steps: [{ occurrence: "x", block: "ns/C1", caption: "c" }] } })),
  ]).then(([a, b]) => {
    assert.equal(a.result.reason, "bad-lines");
    assert.equal(b.result.ok, true);
    assert.equal(port.getSnapshot().tours.length, 1);
  });
});

test("Catalog.lines is by block set: C1 of two projects shows different lines", () => {
  const s = seed([
    { id: "p", title: "P", set: "p", canvases: [{ id: "a", title: "A", placements: [{ block: "C1" }] }] },
    { id: "q", title: "Q", set: "q", canvases: [{ id: "a", title: "A", placements: [{ block: "C1" }] }] },
  ]);
  const cat = { sets: { p: ["C1"], q: ["C1"] }, lines: { p: { C1: range(1, 5) }, q: { C1: range(40, 45) } } };
  const make = (project, id, r) => ({ kind: "tour.create", id, project, canvas: "a", tour: { id: "t", title: "T", steps: [{ occurrence: "x", block: "C1", range: r, caption: "c" }] } });
  assert.equal(applyCommand(s, make("p", "1", [2, 3]), cat).result.ok, true);
  assert.equal(applyCommand(s, make("q", "2", [2, 3]), cat).result.reason, "bad-lines");
  assert.equal(applyCommand(s, make("q", "3", [41, 44]), cat).result.ok, true);
  assert.equal(applyCommand(s, make("p", "4", [41, 44]), cat).result.reason, "bad-lines");
});

test("tour.step.add: at the end or before a step; duplicate, unknown tour or step, and targets checked as on create", () => {
  const s = withTour();
  const st = (occurrence, extra = {}) => ({ occurrence, block: "T2", caption: "Новий.", ...extra });
  let r = okRun(s, cmd("tour.step.add", "a-1", "a", { tour: "walk", step: st("end"), before: null }));
  assert.deepEqual(tourOf(r.state).steps.map(x => x.occurrence), ["one", "two", "again", "end"]);
  r = okRun(r.state, cmd("tour.step.add", "a-2", "a", { tour: "walk", step: st("mid"), before: "two" }));
  assert.deepEqual(tourOf(r.state).steps.map(x => x.occurrence), ["one", "mid", "two", "again", "end"]);
  assert.equal(r.result.rev, 3);
  refused(r.state, cmd("tour.step.add", "a-3", "a", { tour: "walk", step: st("mid"), before: null }), "duplicate-step");
  refused(r.state, cmd("tour.step.add", "a-4", "a", { tour: "nope", step: st("z"), before: null }), "unknown-tour");
  refused(r.state, cmd("tour.step.add", "a-5", "a", { tour: "walk", step: st("z"), before: "nope" }), "unknown-step");
  refused(r.state, cmd("tour.step.add", "a-6", "a", { tour: "walk", step: st("z", { block: "T3" }), before: null }), "not-placed");
  refused(r.state, cmd("tour.step.add", "a-7", "a", { tour: "walk", step: st("z", { block: "ns/C1", range: [10, 11] }), before: null }), "bad-lines");
});

test("tour.step.edit: compare-and-set on the whole step; text and range change, the target never does", () => {
  const s = withTour();
  const two = stepOf(s, "two");
  let r = okRun(s, cmd("tour.step.edit", "e-1", "a", { tour: "walk", occurrence: "two", set: { caption: "Нове пояснення.", range: [21, 25] }, expect: two }));
  assert.deepEqual(stepOf(r.state, "two"), { occurrence: "two", block: "ns/C1", range: [21, 25], caption: "Нове пояснення.", title: "Код" });
  // Any field of "expect" that differs from the stored step: stale, with the current step.
  for (const field of [{ caption: "x" }, { range: [3, 5] }, { title: "інший" }, { block: "T1" }]) {
    const f = refused(r.state, cmd("tour.step.edit", `e-s-${Object.keys(field)[0]}`, "a", { tour: "walk", occurrence: "two", set: { caption: "y" }, expect: { ...two, ...field } }), "stale");
    assert.deepEqual(f.current, stepOf(r.state, "two"));
  }
  const now = stepOf(r.state, "two");
  r = okRun(r.state, cmd("tour.step.edit", "e-2", "a", { tour: "walk", occurrence: "two", set: { title: "", range: null }, expect: now }));
  assert.deepEqual(stepOf(r.state, "two"), { occurrence: "two", block: "ns/C1", caption: "Нове пояснення." }, "title \"\" and range null remove them");
  refused(r.state, cmd("tour.step.edit", "e-3", "a", { tour: "walk", occurrence: "two", set: { range: [11, 12] }, expect: stepOf(r.state, "two") }), "bad-lines");
  assert.equal(validateCommand(cmd("tour.step.edit", "e-4", "a", { tour: "walk", occurrence: "two", set: { block: "T2" }, expect: now })).ok, false, "set cannot name a block");
  assert.equal(validateCommand(cmd("tour.step.edit", "e-5", "a", { tour: "walk", occurrence: "two", set: {}, expect: now })).ok, false);
});

test("a step whose block was taken off: unplace is never refused; text edits work, the range is kept; place brings it back", () => {
  let s = withTour();
  s = okRun(s, cmd("unplace", "u-1", "a", { block: "ns/C1" })).state;
  assert.deepEqual(tourOf(s), T, "the tour is untouched by unplace");
  const two = stepOf(s, "two");
  refused(s, cmd("tour.step.edit", "o-1", "a", { tour: "walk", occurrence: "two", set: { range: [1, 2] }, expect: two }), "not-placed", /range of step two is kept/);
  refused(s, cmd("tour.step.edit", "o-2", "a", { tour: "walk", occurrence: "two", set: { range: null }, expect: two }), "not-placed");
  s = okRun(s, cmd("tour.step.edit", "o-3", "a", { tour: "walk", occurrence: "two", set: { caption: "Поки блока немає.", range: [3, 5] }, expect: two })).state;
  assert.deepEqual(stepOf(s, "two"), { ...two, caption: "Поки блока немає." }, "the same range given again is no change");
  s = okRun(s, cmd("place", "u-2", "a", { block: "ns/C1" })).state;
  assert.deepEqual(stepOf(s, "two").range, [3, 5]);
  okRun(s, cmd("tour.step.edit", "o-4", "a", { tour: "walk", occurrence: "two", set: { range: [4, 6] }, expect: stepOf(s, "two") }));
});

test("tour.step.remove: compare-and-set on the whole step; the last step is never removed alone", () => {
  const s = withTour();
  const two = stepOf(s, "two");
  for (const field of [{ caption: "x" }, { range: [3, 4] }, { title: "" }]) refused(s, cmd("tour.step.remove", `r-${JSON.stringify(field)}`.replace(/[^\w.:~-]/g, ""), "a", { tour: "walk", occurrence: "two", expect: { ...two, ...field } }), "stale");
  let r = okRun(s, cmd("tour.step.remove", "r-1", "a", { tour: "walk", occurrence: "two", expect: two }));
  r = okRun(r.state, cmd("tour.step.remove", "r-2", "a", { tour: "walk", occurrence: "one", expect: stepOf(r.state, "one") }));
  assert.deepEqual(tourOf(r.state).steps.map(x => x.occurrence), ["again"]);
  refused(r.state, cmd("tour.step.remove", "r-3", "a", { tour: "walk", occurrence: "again", expect: stepOf(r.state, "again") }), "last-step", /remove the tour with tour\.remove/);
  refused(r.state, cmd("tour.step.remove", "r-4", "a", { tour: "walk", occurrence: "gone", expect: two }), "unknown-step");
});

test("tour.remove: only a tour that is still exactly expect (title, steps in order, every field of every step)", () => {
  const s = withTour();
  const changes = [
    t => { t.title = "x"; },
    t => { t.steps[1].caption = "x"; },
    t => { t.steps[1].range = [3, 4]; },
    t => { delete t.steps[1].title; },
    t => { t.steps.reverse(); },
    t => { t.steps.pop(); },
  ];
  changes.forEach((ch, i) => {
    const e = structuredClone(T); ch(e);
    const f = refused(s, cmd("tour.remove", `d-${i}`, "a", { tour: "walk", expect: e }), "stale");
    assert.deepEqual(f.current, T);
  });
  refused(s, cmd("tour.remove", "d-x", "a", { tour: "nope", expect: { ...T, id: "nope" } }), "unknown-tour");
  const r = okRun(s, cmd("tour.remove", "d-ok", "a", { tour: "walk", expect: T }));
  assert.equal(r.result.tour, "walk");
  assert.deepEqual(snapshot(r.state, "p~a").tours, []);
  assert.equal(r.result.rev, 2);
});

test("bad tour commands are refused at the boundary", () => {
  const no = c => assert.equal(validateCommand(c).ok, false, JSON.stringify(c));
  no(cmd("tour.create", "v1", "a", { tour: { ...T, steps: [] } }));
  no(cmd("tour.create", "v2", "a", { tour: { ...T, id: "constructor" } }));
  no(cmd("tour.create", "v3", "a", { tour: T, extra: 1 }));
  no(cmd("tour.step.add", "v4", "a", { tour: "walk", step: { occurrence: "__proto__", block: "T1", caption: "c" }, before: null }));
  no(cmd("tour.step.add", "v5", "a", { tour: "walk", step: { occurrence: "z", block: "T1", caption: "c" } }));
  no(cmd("tour.step.remove", "v6", "a", { tour: "walk", occurrence: "two" }));
  no(cmd("tour.remove", "v7", "a", { tour: "walk" }));
  no(cmd("tour.step.edit", "v8", "a", { tour: "walk", occurrence: "two", set: { range: [5, 3] }, expect: T.steps[1] }));
});

// ---------- on disk: lines from the code, /2 → /1, restart, retry ----------

import { readFileSync, existsSync } from "node:fs";
import { linesOfProject } from "../persist/node.mjs";
import { loadProject } from "../lib/project.mjs";
import { projectInput, readCollection } from "../state/dist/collection.js";

const EX = join(ROOT, "examples");
/** examples/project-shop in a fresh projects folder (absolute paths to its reviews and repo). repo: the code's folder. */
function shopRoot(t, repo = join(EX, "fixture", "repo")) {
  const root = mkdtempSync(join(tmpdir(), "canvas-shop-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "shop"));
  writeShop(root, repo);
  return root;
}
function writeShop(root, repo) {
  const p = JSON.parse(readFileSync(join(EX, "project-shop", "project.json"), "utf8"));
  p.sources.main.repo = repo;
  p.imports = p.imports.map(im => ({ ...im, review: join(EX, "project-shop", im.review) }));
  writeFileSync(join(root, "shop", "project.json"), JSON.stringify(p, null, 2));
}
const shopCmd = (kind, id, canvas, extra) => ({ kind, id, project: "shop", canvas, ...extra });
const ST = { id: "cents", title: "Центи", steps: [
  { occurrence: "round", block: "money/C1", range: [8, 9], caption: "Округлення." },
  { occurrence: "cart", block: "F1", range: [17, 19], caption: "Де знижку застосовують." },
  { occurrence: "log", block: "L1", range: [2, 2], caption: "Падіння." },
] };
const canvasFile = (root, c) => join(root, "shop", "canvases", `${c}.json`);

test("the disk store knows each block's lines from its code; a tour's ranges are checked against them", t => {
  const root = shopRoot(t);
  const s = openProjects(root);
  assert.deepEqual(s.problems, []);
  assert.equal(s.commit(shopCmd("tour.create", "d-1", "investigate", { tour: ST })).result.ok, true);
  const bad = s.commit(shopCmd("tour.create", "d-2", "investigate", { tour: { ...ST, id: "x", steps: [{ ...ST.steps[0], range: [14, 15] }] } }));
  assert.equal(bad.result.reason, "bad-lines", "money/C1 does not show 14–15");
});

test("canvas-state/2 → /1 when the last tour goes; after a restart the answers of both ids are the same", t => {
  const root = shopRoot(t);
  let s = openProjects(root);
  const create = s.commit(shopCmd("tour.create", "k-1", "investigate", { tour: ST }));
  assert.equal(JSON.parse(readFileSync(canvasFile(root, "investigate"), "utf8")).format, "canvas-state/2");
  const remove = s.commit(shopCmd("tour.remove", "k-2", "investigate", { tour: "cents", expect: ST }));
  assert.equal(remove.result.ok, true);
  const file = JSON.parse(readFileSync(canvasFile(root, "investigate"), "utf8"));
  assert.equal(file.format, "canvas-state/1");
  assert.ok(!("tours" in file));
  assert.deepEqual(file.done.map(d => d.id), ["k-1", "k-2"], "the answers stay in the /1 file");
  const before = s.getSnapshot("shop", "investigate");
  // Restart.
  s = openProjects(root);
  assert.deepEqual(s.problems, []);
  assert.deepEqual(s.getSnapshot("shop", "investigate"), before);
  assert.deepEqual(s.commit(shopCmd("tour.create", "k-1", "investigate", { tour: ST })).result, create.result, "a retry of the create is answered, not applied again");
  assert.deepEqual(s.commit(shopCmd("tour.remove", "k-2", "investigate", { tour: "cents", expect: ST })).result, remove.result);
  assert.deepEqual(s.getSnapshot("shop", "investigate"), before);
  assert.equal(s.commit(shopCmd("tour.create", "k-1", "investigate", { tour: { ...ST, title: "Інший" } })).result.reason, "id-reused");
  // Restart with the tour in place: /2 reads back the same.
  assert.equal(s.commit(shopCmd("tour.create", "k-3", "investigate", { tour: ST })).result.ok, true);
  const withTour = s.getSnapshot("shop", "investigate");
  s = openProjects(root);
  assert.deepEqual(s.getSnapshot("shop", "investigate"), withTour);
  assert.deepEqual(withTour.tours, [ST]);
});

test("code that cannot be read: the project and its tours load whole, no new range on that code, old routes read whole", t => {
  const root = shopRoot(t);
  let s = openProjects(root);
  assert.equal(s.commit(shopCmd("tour.create", "f-1", "investigate", { tour: ST })).result.ok, true);
  const written = readFileSync(canvasFile(root, "investigate"), "utf8");
  // The project's own code is gone (the repo moved): F1 can no longer be read.
  writeShop(root, join(root, "no-such-repo"));
  const lines = linesOfProject(join(root, "shop", "project.json"));
  assert.equal(lines.F1, undefined, "F1's code cannot be read");
  assert.deepEqual(lines.L1, [1, 2, 3], "a text block keeps the lines its description holds");
  assert.ok(lines["money/C1"]?.length, "another review's code is still read");
  s = openProjects(root);
  assert.deepEqual(s.problems, []);
  assert.deepEqual(s.getSnapshot("shop", "investigate").tours, [ST], "nothing of the tour is dropped");
  assert.equal(readFileSync(canvasFile(root, "investigate"), "utf8"), written, "and nothing is rewritten");
  const cart = ST.steps[1];
  assert.equal(s.commit(shopCmd("tour.step.edit", "f-2", "investigate", { tour: "cents", occurrence: "cart", set: { range: [17, 18] }, expect: cart })).result.reason, "bad-lines");
  assert.equal(s.commit(shopCmd("tour.step.edit", "f-3", "investigate", { tour: "cents", occurrence: "cart", set: { caption: "Поки коду немає." }, expect: cart })).result.ok, true);
  assert.equal(s.commit(shopCmd("tour.step.add", "f-4", "investigate", { tour: "cents", step: { occurrence: "log2", block: "L1", range: [1, 3], caption: "Увесь журнал." }, before: null })).result.ok, true);
  // The read model of the same project, loaded without the code: routes of the reviews whole, ranges kept.
  const P = projectInput(loadProject(join(root, "shop", "project.json")).model);
  assert.ok(P.ok);
  const col = readCollection(P.value, "investigate", s.getState().canvases["shop~investigate"], s.getSnapshot("shop", "investigate").tours);
  assert.ok(col.ok, JSON.stringify(col));
  assert.deepEqual(col.value.routes.map(r => [r.id, r.steps.length]), [["money/base", 3], ["validation/checks", 2]]);
  assert.deepEqual(col.value.routes[0].steps[2].targets.map(x => x.range), [null, { a: 12, b: 13 }, { a: 17, b: 19 }]);
  assert.deepEqual(col.value.tours[0].steps[1].target, { block: "F1", range: { a: 17, b: 19 }, status: "on" });
  assert.ok(!existsSync(join(root, "no-such-repo")));
});

// ---------- lines on demand: a reload reads no code ----------

import { lineSource, linesKeyOfProject } from "../persist/node.mjs";

/** A line source that counts its calls (by project folder) around the real one; fail: projects whose read throws. */
function countingSource(fail = new Set()) {
  const calls = { key: [], read: [] };
  const name = pj => pj.split("/").at(-2);
  return {
    calls,
    key(pj) { calls.key.push(name(pj)); return lineSource.key(pj); },
    read(pj) { calls.read.push(name(pj)); if (fail.has(name(pj))) throw new Error("git is gone"); return lineSource.read(pj); },
  };
}
/** Two shop projects in one folder: "shop" and "shop2". */
function twoShops(t) {
  const root = shopRoot(t);
  mkdirSync(join(root, "shop2"));
  const p = JSON.parse(readFileSync(join(root, "shop", "project.json"), "utf8"));
  writeFileSync(join(root, "shop2", "project.json"), JSON.stringify({ ...p, id: "shop2" }, null, 2));
  return root;
}
const rangeCmd = (project, id, canvas = "investigate") => ({ kind: "tour.create", id, project, canvas, tour: { ...ST, id: `t-${id}` } });

test("(a) opening and reloading a folder reads no code: the line source is not called", t => {
  const root = twoShops(t);
  const src = countingSource();
  const s = openProjects(root, { lines: src });
  assert.deepEqual(s.problems, []);
  s.commit({ kind: "move", id: "m-1", project: "shop", canvas: "investigate", block: "F1", expect: null, to: { x: 1, y: 2 } });
  s.commit({ kind: "tour.create", id: "nr-1", project: "shop", canvas: "investigate", tour: { id: "plain", title: "P", steps: [{ occurrence: "a", block: "F1", caption: "c" }] } });
  openProjects(root, { lines: src });                                    // a restart
  assert.deepEqual(src.calls, { key: [], read: [] }, "no load, move or tour without a range reads code");
});

test("(b) a command with a range reads its own project's lines once; the next one is served from the cache", t => {
  const root = twoShops(t);
  const src = countingSource();
  const s = openProjects(root, { lines: src });
  assert.equal(s.commit(rangeCmd("shop", "r-1")).result.ok, true);
  assert.deepEqual(src.calls.read, ["shop"]);
  assert.equal(s.commit(rangeCmd("shop", "r-2")).result.ok, true);
  assert.equal(s.commit({ kind: "tour.step.edit", id: "r-3", project: "shop", canvas: "investigate", tour: "t-r-1", occurrence: "round", set: { range: [8, 8] }, expect: ST.steps[0] }).result.ok, true);
  assert.deepEqual(src.calls.read, ["shop"], "read once; the key is checked each time");
  assert.equal(src.calls.key.length, 3);
  // A retry of a done id needs no lines at all.
  const k = src.calls.key.length;
  assert.equal(s.commit(rangeCmd("shop", "r-1")).result.ok, true);
  assert.equal(src.calls.key.length, k);
});

test("(c) an import into one project reads its lines again on the next range; the other project keeps its cache", t => {
  const root = twoShops(t);
  const src = countingSource();
  const s = openProjects(root, { lines: src });
  assert.equal(s.commit(rangeCmd("shop", "c-1")).result.ok, true);
  assert.equal(s.commit(rangeCmd("shop2", "c-2")).result.ok, true);
  assert.deepEqual(src.calls.read, ["shop", "shop2"]);
  const imp = s.importBlock({ id: "imp-1", project: "shop", title: "Нотатка", entry: "index.html", files: [{ path: "index.html", bytes: new TextEncoder().encode("<h1>Нотатка</h1>") }] });
  assert.equal(imp.ok, true, JSON.stringify(imp));
  assert.deepEqual(src.calls.read, ["shop", "shop2"], "the import itself (and its reload) reads no code");
  assert.equal(s.commit(rangeCmd("shop2", "c-3")).result.ok, true);
  assert.deepEqual(src.calls.read, ["shop", "shop2"], "shop2 is unchanged: from the cache");
  assert.equal(s.commit(rangeCmd("shop", "c-4")).result.ok, true);
  assert.deepEqual(src.calls.read, ["shop", "shop2", "shop"], "shop's project.json changed: read again");
});

test("(d) a line source that throws: bad-lines for the range, the project and its tours whole, other commands work", t => {
  const root = shopRoot(t);
  let s = openProjects(root);
  assert.equal(s.commit(rangeCmd("shop", "g-1")).result.ok, true);
  const tours = s.getSnapshot("shop", "investigate").tours;
  s = openProjects(root, { lines: countingSource(new Set(["shop"])) });
  assert.deepEqual(s.problems, []);
  assert.deepEqual(s.getSnapshot("shop", "investigate").tours, tours);
  const r = s.commit(rangeCmd("shop", "g-2"));
  assert.equal(r.result.reason, "bad-lines");
  assert.match(r.result.message, /lines of money\/C1 are not available/);
  assert.equal(s.commit({ kind: "tour.step.edit", id: "g-3", project: "shop", canvas: "investigate", tour: "t-g-1", occurrence: "round", set: { caption: "Без коду." }, expect: ST.steps[0] }).result.ok, true);
  assert.deepEqual(s.getSnapshot("shop", "investigate").tours[0].steps[0].range, [8, 9]);
});

test("the key of a project's lines: the same while nothing changed; a new commit on its branch or a new description changes it; a folder source is volatile", t => {
  const base = mkdtempSync(join(tmpdir(), "canvas-key-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const repo = join(base, "repo");
  execFileSync("git", ["clone", "-q", join(EX, "fixture", "repo"), repo]);
  mkdirSync(join(base, "p"));
  const pj = join(base, "p", "project.json");
  const write = extra => writeFileSync(pj, JSON.stringify({ format: "canvas-project/1", id: "p", title: "P", sources: { main: { repo, head: "main" } },
    blocks: [{ id: "F1", kind: "code", path: "shop/cart.py", lines: "all", ...extra }], canvases: [] }));
  write({});
  const k1 = linesKeyOfProject(pj).key;
  assert.match(k1, /^[0-9a-f]{64}$/);
  assert.deepEqual(linesKeyOfProject(pj), { key: k1, volatile: false });
  const g = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a]);
  writeFileSync(join(repo, "shop", "cart.py"), readFileSync(join(repo, "shop", "cart.py"), "utf8") + "\n# one more line\n");
  g("commit", "-qam", "more");
  const k2 = linesKeyOfProject(pj).key;
  assert.notEqual(k2, k1, "the branch moved");
  write({ note: "x" });
  assert.notEqual(linesKeyOfProject(pj).key, k2, "the description changed");
  assert.equal(linesKeyOfProject(join(EX, "project-content", "project.json")).volatile, true, "a plain folder source");
  rmSync(repo, { recursive: true, force: true });
  assert.equal(linesKeyOfProject(pj).volatile, true, "a repository that is gone");
});

test("(e) volatile lines (a folder source) are never kept: read for every command; stable ones stay", t => {
  const root = twoShops(t);
  const src = countingSource();
  const key = src.key;
  src.key = pj => ({ ...key(pj), volatile: pj.includes("/shop/") });   // shop: as if its code were a plain folder
  const s = openProjects(root, { lines: src });
  for (const [p, id] of [["shop", "v-1"], ["shop", "v-2"], ["shop2", "v-3"], ["shop2", "v-4"]]) assert.equal(s.commit(rangeCmd(p, id)).result.ok, true);
  assert.deepEqual(src.calls.read, ["shop", "shop", "shop2"]);
});
