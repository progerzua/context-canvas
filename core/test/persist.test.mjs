// The disk adapter (core/persist): a folder of projects is the store. Every test works in its own temp folder,
// writes through the real core/state kernel and reopens the folder from disk, with no browser and no server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFs, openProjects } from "../persist/node.mjs";

const ALPHA = {
  format: "canvas-project/1", id: "alpha", title: "Alpha",
  blocks: [
    { id: "T1", kind: "text", title: "one", content: "a\nb" },
    { id: "T2", kind: "text", title: "two", content: "c" },
    { id: "T3", kind: "text", title: "three", content: "d" },
  ],
  canvases: [
    { id: "main", title: "Main", placements: ["T1", { block: "T2", x: 10, y: 20 }] },
    { id: "side", title: "Side", placements: ["T1"] },
  ],
};

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "canvas-persist-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "alpha"));
  writeFileSync(join(root, "alpha", "project.json"), JSON.stringify(ALPHA, null, 2));
  return root;
}
const on = (kind, id, canvas, extra = {}) => ({ kind, id, project: "alpha", canvas, ...extra });
const read = (...p) => readFileSync(join(...p), "utf8");
const temps = dir => (existsSync(dir) ? readdirSync(dir).filter(n => n.startsWith(".tmp-")) : []);
const everySnapshot = s => Object.fromEntries(s.getState().projects.flatMap(p => p.canvases.map(c => [`${p.id}~${c}`, s.getSnapshot(p.id, c)])));

test("round trip: create a project and a canvas, move, pin; a reopened store sees the same", t => {
  const root = fixture(t);
  const s = openProjects(root);
  assert.deepEqual(s.problems, []);
  assert.deepEqual(s.getState().projects.map(p => [p.id, p.canvases]), [["alpha", ["main", "side"]]]);

  const p = s.commit({ kind: "project.create", id: "op-1", title: "Бета", set: "new" });
  assert.equal(p.result.ok, true);
  assert.equal(p.result.project, "beta");
  assert.ok(existsSync(join(root, "beta", "project.json")));
  const c = s.commit({ kind: "canvas.create", id: "op-2", project: "alpha", title: "Investigate" });
  assert.equal(c.result.canvas, "investigate");
  assert.equal(s.commit(on("place", "op-3", "investigate", { block: "T3", to: { x: 5, y: 6 } })).result.ok, true);
  const mv = s.commit(on("move", "op-4", "main", { block: "T2", expect: { x: 10, y: 20 }, to: { x: 300, y: 40 } }));
  assert.equal(mv.result.ok, true);
  assert.equal(mv.snapshot.rev, 1);
  assert.equal(s.commit(on("pin.add", "op-5", "main", { pin: { id: "k1", x: 1, y: 2, note: "тут" } })).result.ok, true);

  // The data and the answer of its id are in one file.
  const main = JSON.parse(read(root, "alpha", "canvases", "main.json"));
  assert.equal(main.rev, 2);
  assert.deepEqual(main.placements, ["T1", { block: "T2", x: 300, y: 40 }]);
  assert.deepEqual(main.done.map(d => d.id), ["op-4", "op-5"]);
  assert.ok(!existsSync(join(root, "alpha", "canvases", "side.json")), "an untouched inline canvas is not copied to a file");
  // project.json of alpha is never rewritten.
  assert.deepEqual(JSON.parse(read(root, "alpha", "project.json")), ALPHA);

  const again = openProjects(root);
  assert.deepEqual(again.problems, []);
  assert.deepEqual(again.getState().projects, s.getState().projects);
  assert.deepEqual(everySnapshot(again), everySnapshot(s));
  assert.deepEqual(again.getState().doneOrder, s.getState().doneOrder);
  assert.deepEqual(again.getState().projects.map(p => [p.id, p.title, p.canvases]),
    [["alpha", "Alpha", ["main", "side", "investigate"]], ["beta", "Бета", []]]);
  assert.deepEqual(again.getSnapshot("alpha", "main").pins, [{ id: "k1", n: 1, x: 1, y: 2, note: "тут" }]);
  assert.deepEqual(temps(root), []);
});

test("the new project and canvas keep working after a reopen", t => {
  const root = fixture(t);
  const s = openProjects(root);
  s.commit({ kind: "project.create", id: "p1", title: "Beta", set: "new" });
  s.commit({ kind: "canvas.create", id: "c1", project: "beta", title: "First" });
  const r = openProjects(root);
  assert.deepEqual(r.getState().projects.find(p => p.id === "beta"), { id: "beta", title: "Beta", set: "beta", canvases: ["first"] });
  assert.deepEqual(r.getSnapshot("beta", "first"), { rev: 0, placements: {}, pins: [], imported: false, tours: [] });
  assert.equal(r.commit({ kind: "pin.add", id: "x1", project: "beta", canvas: "first", pin: { id: "a", x: 0, y: 0, note: "" } }).result.ok, true);
  assert.equal(r.commit({ kind: "place", id: "x2", project: "beta", canvas: "first", block: "T1" }).result.reason, "unknown-block", "blocks of alpha are not blocks of beta");
  assert.equal(openProjects(root).getSnapshot("beta", "first").pins.length, 1);
});

test("inline canvases are the starting state; a canvas file of the same id replaces one entirely", t => {
  const root = fixture(t);
  openProjects(root).commit(on("unplace", "u1", "main", { block: "T1" }));
  // A later edit of the inline canvas does not leak into the canvas that now has a file.
  const edited = { ...ALPHA, canvases: [{ ...ALPHA.canvases[0], placements: ["T1", "T2", "T3"] }, { id: "side", title: "Side 2", placements: ["T3"] }] };
  writeFileSync(join(root, "alpha", "project.json"), JSON.stringify(edited));
  const s = openProjects(root);
  assert.deepEqual(Object.keys(s.getSnapshot("alpha", "main").placements), ["T2"]);
  assert.deepEqual(s.getSnapshot("alpha", "side").placements, { T3: { manual: null } });
  assert.equal(s.getState().canvases["alpha~side"].title, "Side 2");
});

test("retries survive a restart: the same id gives the same answer and changes nothing; another payload is id-reused", t => {
  const root = fixture(t);
  const s = openProjects(root);
  const move = on("move", "m1", "main", { block: "T2", expect: { x: 10, y: 20 }, to: { x: 1, y: 1 } });
  const first = s.commit(move);
  const proj = s.commit({ kind: "project.create", id: "p1", title: "Beta", set: "new" });
  const canv = s.commit({ kind: "canvas.create", id: "c1", project: "alpha", title: "Extra" });
  const stale = s.commit(on("move", "m2", "main", { block: "T2", expect: { x: 10, y: 20 }, to: { x: 9, y: 9 } }));
  assert.equal(stale.result.reason, "stale");
  const before = read(root, "alpha", "canvases", "main.json");

  const r = openProjects(root);
  assert.deepEqual(r.commit(move).result, first.result);
  assert.equal(r.getSnapshot("alpha", "main").rev, 1);
  assert.deepEqual(r.commit({ kind: "project.create", id: "p1", title: "Beta", set: "new" }).result, proj.result);
  assert.deepEqual(r.commit({ kind: "canvas.create", id: "c1", project: "alpha", title: "Extra" }).result, canv.result);
  // A refusal is an answer too: after the restart the retry is refused the same way, even if it would now pass.
  r.commit(on("move", "m3", "main", { block: "T2", expect: { x: 1, y: 1 }, to: { x: 10, y: 20 } }));
  assert.deepEqual(r.commit(on("move", "m2", "main", { block: "T2", expect: { x: 10, y: 20 }, to: { x: 9, y: 9 } })).result, stale.result);
  assert.equal(r.commit({ ...move, to: { x: 2, y: 2 } }).result.reason, "id-reused");

  assert.deepEqual(readdirSync(root).filter(n => !n.startsWith(".")).sort(), ["alpha", "beta"]);
  assert.deepEqual(r.getState().projects.find(p => p.id === "alpha").canvases, ["main", "side", "extra"]);
  assert.notEqual(read(root, "alpha", "canvases", "main.json"), before, "m3 was applied");
  assert.equal(JSON.parse(read(root, "alpha", "canvases", "main.json")).rev, 2);
});

test("a failed write is a visible storage refusal: files and state stay, and the same id can succeed later", t => {
  const root = fixture(t);
  let fail = false;
  const fs = { ...nodeFs, rename(a, b) { if (fail) throw new Error("disk full"); nodeFs.rename(a, b); } };
  const s = openProjects(root, { fs });
  s.commit(on("pin.add", "a1", "main", { pin: { id: "k1", x: 0, y: 0, note: "" } }));
  const before = read(root, "alpha", "canvases", "main.json");

  fail = true;
  const cmd = on("move", "m1", "main", { block: "T2", expect: { x: 10, y: 20 }, to: { x: 7, y: 7 } });
  const bad = s.commit(cmd);
  assert.equal(bad.result.reason, "storage");
  assert.match(bad.result.message, /disk full/);
  assert.equal(bad.snapshot.rev, 1);
  assert.equal(read(root, "alpha", "canvases", "main.json"), before);
  assert.deepEqual(temps(join(root, "alpha", "canvases")), []);
  assert.equal(s.commit({ kind: "project.create", id: "p1", title: "Beta", set: "new" }).result.reason, "storage");
  assert.deepEqual(temps(root), []);
  assert.ok(!existsSync(join(root, "beta")));

  fail = false;
  assert.equal(s.commit(cmd).result.ok, true);
  assert.equal(s.commit({ kind: "project.create", id: "p1", title: "Beta", set: "new" }).result.ok, true);
  const r = openProjects(root);
  assert.deepEqual(r.getSnapshot("alpha", "main").placements.T2, { manual: { x: 7, y: 7 } });
  assert.equal(r.getSnapshot("alpha", "main").rev, 2);
});

test("a crash leaves only temp entries: they are never read and are removed on open", t => {
  const root = fixture(t);
  const s = openProjects(root);
  s.commit(on("pin.add", "a1", "main", { pin: { id: "k1", x: 0, y: 0, note: "kept" } }));
  // A process that died after writing temp files but before the rename.
  let crash = true;
  const dying = { ...nodeFs, rename(a, b) { if (crash) throw new Error("killed"); nodeFs.rename(a, b); }, remove() {} };
  const d = openProjects(root, { fs: dying });
  assert.equal(d.commit(on("pin.add", "a2", "main", { pin: { id: "k2", x: 0, y: 0, note: "lost" } })).result.reason, "storage");
  assert.equal(d.commit({ kind: "project.create", id: "p1", title: "Gamma", set: "new" }).result.reason, "storage");
  assert.equal(temps(join(root, "alpha", "canvases")).length, 1);
  assert.equal(temps(root).length, 1);
  writeFileSync(join(root, "alpha", "canvases", ".tmp-x-side.json"), "{ not json");

  crash = false;
  const r = openProjects(root);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.getSnapshot("alpha", "main").pins.map(p => p.note), ["kept"]);
  assert.ok(!r.getState().projects.some(p => p.id === "gamma"));
  assert.deepEqual(temps(root), []);
  assert.deepEqual(temps(join(root, "alpha", "canvases")), []);
  // The ids that never landed are free: a retry applies them once.
  assert.equal(r.commit(on("pin.add", "a2", "main", { pin: { id: "k2", x: 0, y: 0, note: "lost" } })).result.ok, true);
  assert.equal(r.commit({ kind: "project.create", id: "p1", title: "Gamma", set: "new" }).result.project, "gamma");
});

test("a damaged project is reported and left alone; the others open", t => {
  const root = fixture(t);
  mkdirSync(join(root, "alpha", "canvases"));
  const bad = JSON.stringify({ format: "canvas-state/1", id: "main", title: "Main", rev: 3, placements: ["T1", "Z9"], pins: [], remembered: {}, imported: false, done: [] });
  writeFileSync(join(root, "alpha", "canvases", "main.json"), bad);
  mkdirSync(join(root, "other"));
  writeFileSync(join(root, "other", "project.json"), JSON.stringify({ format: "canvas-project/1", id: "other", title: "Other", canvases: [] }));
  mkdirSync(join(root, "Not_A_Key"));
  const s = openProjects(root);
  assert.deepEqual(s.getState().projects.map(p => p.id), ["other"]);
  assert.ok(s.problems.some(p => p.includes("main.json.placements[1]") && p.includes("Z9")), s.problems.join("\n"));
  assert.ok(s.problems.some(p => p.includes("Not_A_Key")));
  assert.equal(read(root, "alpha", "canvases", "main.json"), bad);
  // A new project cannot take the folder of a damaged one.
  const taken = s.commit({ kind: "project.create", id: "p1", title: "Alpha", set: "new" });
  assert.equal(taken.result.reason, "bad-command");
  assert.match(taken.result.message, /folder alpha is taken by a project that could not be opened/);
  assert.equal(read(root, "alpha", "canvases", "main.json"), bad, "the damaged project stays untouched");
  assert.equal(s.commit({ kind: "project.create", id: "p2", title: "Alpha 2", set: "new" }).result.ok, true, "another name works");
});

test("commands are checked at the boundary", t => {
  const root = fixture(t);
  const s = openProjects(root);
  assert.equal(s.commit({ kind: "move", id: "x" }).result.reason, "bad-command");
  assert.equal(s.commit(null).result.reason, "bad-command");
  assert.equal(s.commit({ kind: "project.create", id: "p1", title: "Copy", set: "alpha" }).result.reason, "bad-command");
  assert.equal(s.commit(on("move", "m1", "nope", { block: "T1", expect: null, to: { x: 1, y: 1 } })).result.reason, "unknown-canvas");
  // That refusal is kept in the project's own record, not in a canvas file.
  assert.deepEqual(JSON.parse(read(root, "alpha", ".store.json")).done.map(d => d.id), ["m1"]);
  assert.equal(s.commit({ kind: "canvas.create", id: "c1", project: "ghost", title: "X" }).result.reason, "unknown-project");
  assert.deepEqual(JSON.parse(read(root, ".store.json")).done.map(d => d.id), ["c1"]);
  const r = openProjects(root);
  assert.equal(r.commit({ kind: "canvas.create", id: "c1", project: "ghost", title: "X" }).result.reason, "unknown-project");
  assert.deepEqual(r.getState().doneOrder, ["m1", "c1"]);
});

test("a flush that fails after the rename: the store reads the disk again and the written change is never lost", t => {
  const root = fixture(t);
  // failFlush: how many flushes of a folder that has just received a rename fail (not the temp folder's own).
  let failFlush = 0, failRead = false;
  const fs = {
    ...nodeFs,
    syncDir(p) { if (failFlush > 0 && !p.split("/").pop().startsWith(".tmp-")) { failFlush--; throw new Error("fsync EIO"); } nodeFs.syncDir(p); },
    list(p) { if (failRead) throw new Error("EIO on read"); return nodeFs.list(p); },
  };
  const s = openProjects(root, { fs });
  const move = on("move", "m1", "main", { block: "T2", expect: { x: 10, y: 20 }, to: { x: 50, y: 60 } });
  failFlush = 1;
  const r1 = s.commit(move);
  assert.equal(r1.result.reason, "storage");
  // The rename landed, so what the store shows now is what is on disk.
  assert.deepEqual(r1.snapshot.placements.T2, { manual: { x: 50, y: 60 } });
  assert.equal(r1.snapshot.rev, 1);
  // The next command builds on the written move instead of writing over it.
  assert.equal(s.commit(on("pin.add", "a1", "main", { pin: { id: "k1", x: 0, y: 0, note: "" } })).result.rev, 2);
  // A retry gets the answer recorded on disk and applies nothing again.
  const again = s.commit(move);
  assert.equal(again.result.ok, true);
  assert.equal(again.snapshot.rev, 2);

  failFlush = 1;
  assert.equal(s.commit({ kind: "project.create", id: "p1", title: "Beta", set: "new" }).result.reason, "storage");
  assert.ok(s.getState().projects.some(p => p.id === "beta"), "the renamed folder is seen");
  assert.equal(s.commit({ kind: "project.create", id: "p1", title: "Beta", set: "new" }).result.project, "beta");

  // While the folder cannot be read again, nothing is applied blindly.
  failFlush = 1;
  failRead = true;
  assert.equal(s.commit(on("pin.add", "a2", "main", { pin: { id: "k2", x: 0, y: 0, note: "" } })).result.reason, "storage");
  assert.equal(s.commit(on("pin.add", "a3", "main", { pin: { id: "k3", x: 0, y: 0, note: "" } })).result.reason, "storage");
  failRead = false;
  const back = s.commit(on("pin.add", "a3", "main", { pin: { id: "k3", x: 0, y: 0, note: "" } }));
  assert.equal(back.result.ok, true);

  const r = openProjects(root);
  assert.deepEqual(r.getSnapshot("alpha", "main").placements.T2, { manual: { x: 50, y: 60 } });
  assert.deepEqual(r.getSnapshot("alpha", "main").pins.map(p => p.id), ["k1", "k2", "k3"]);
  assert.deepEqual(r.getSnapshot("alpha", "main"), s.getSnapshot("alpha", "main"));
});
