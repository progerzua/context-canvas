// Files changed outside the server while it runs: before a write the store checks the disk still holds the version
// it read. If not, the outside version is kept and read again, the command is refused as an explicit conflict, and
// open pages get the re-read state with a newer rev.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openProjects } from "../persist/node.mjs";
import { createHub } from "../persist/dist/hub.js";

const PROJECT = {
  format: "canvas-project/1", id: "alpha", title: "Alpha",
  blocks: [{ id: "T1", kind: "text", content: "a" }, { id: "T2", kind: "text", content: "b" }],
  canvases: [{ id: "main", title: "Main", placements: [{ block: "T1", x: 0, y: 0 }, "T2"] }],
};
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "canvas-external-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "alpha"));
  writeFileSync(join(root, "alpha", "project.json"), JSON.stringify(PROJECT, null, 2));
  return root;
}
const file = (root, ...p) => join(root, "alpha", ...p);
const move = (id, expect, to) => ({ kind: "move", id, project: "alpha", canvas: "main", block: "T1", expect, to });
const pinAdd = (id, pid, note) => ({ kind: "pin.add", id, project: "alpha", canvas: "main", pin: { id: pid, x: 0, y: 0, note } });

test("a canvas file edited by hand is kept: the command is an explicit conflict, the state is read again", t => {
  const root = setup(t);
  const s = openProjects(root);
  const events = [];
  const hub = createHub(s, { now: () => 0, after: () => () => {} });
  hub.subscribe(e => events.push(e));
  s.commit(pinAdd("a1", "k1", "first"));
  // Someone edits the file: a note and a position, the rev left as it was.
  const c = JSON.parse(readFileSync(file(root, "canvases", "main.json"), "utf8"));
  c.pins[0].note = "edited by hand";
  c.placements[0] = { block: "T1", x: 500, y: 500 };
  const outside = JSON.stringify(c, null, 2);
  writeFileSync(file(root, "canvases", "main.json"), outside);

  return hub.submit(move("m1", { x: 0, y: 0 }, { x: 10, y: 10 }), { role: "gui", session: "p" }).then(async out => {
    assert.equal(out.result.ok, false);
    assert.equal(out.result.reason, "stale");
    assert.deepEqual(out.result.current, { conflict: "external", file: "alpha/canvases/main.json" });
    assert.equal(readFileSync(file(root, "canvases", "main.json"), "utf8"), outside, "the outside version is not overwritten");
    assert.equal(out.snapshot.pins[0].note, "edited by hand");
    assert.deepEqual(out.snapshot.placements.T1, { manual: { x: 500, y: 500 } });
    assert.ok(out.snapshot.rev > 1, "a newer rev, so open pages take it");
    assert.ok(events.some(e => e.type === "snapshot" && e.snapshot.rev === out.snapshot.rev), "subscribers are told");
    // The reader's next move starts from what is there now, and keeps the outside edit.
    const again = await hub.submit(move("m2", { x: 500, y: 500 }, { x: 20, y: 20 }), { role: "gui", session: "p" });
    assert.equal(again.result.ok, true);
    const now = JSON.parse(readFileSync(file(root, "canvases", "main.json"), "utf8"));
    assert.equal(now.pins[0].note, "edited by hand");
    assert.deepEqual(now.placements[0], { block: "T1", x: 20, y: 20 });
    assert.ok(now.rev > c.rev);
    // The refused id was not recorded: sent again, it is judged against the current state.
    assert.equal((await hub.submit(move("m1", { x: 0, y: 0 }, { x: 10, y: 10 }), { role: "gui", session: "p" })).result.reason, "stale");
  });
});

test("a canvas file created by hand for an inline canvas is not overwritten", t => {
  const root = setup(t);
  const s = openProjects(root);
  mkdirSync(file(root, "canvases"));
  const outside = JSON.stringify({ format: "canvas-state/1", id: "main", title: "Main", rev: 0, placements: ["T2"], pins: [], remembered: {}, imported: false, done: [] });
  writeFileSync(file(root, "canvases", "main.json"), outside);
  const out = s.commit(pinAdd("a1", "k1", ""));
  assert.equal(out.result.current?.conflict, "external");
  assert.equal(readFileSync(file(root, "canvases", "main.json"), "utf8"), outside);
  assert.deepEqual(Object.keys(out.snapshot.placements), ["T2"]);
  assert.equal(s.commit(pinAdd("a1", "k1", "")).result.ok, true);
});

test("project.json edited by hand: an import is a conflict, the edit stays, the retry imports on top of it", t => {
  const root = setup(t);
  const s = openProjects(root);
  const edited = JSON.stringify({ ...PROJECT, title: "Alpha (renamed by hand)" }, null, 2);
  writeFileSync(file(root, "project.json"), edited);
  const imp = { id: "i1", project: "alpha", title: "Doc", entry: "index.html", files: [{ path: "index.html", bytes: new TextEncoder().encode("<p>x</p>") }] };
  const r = s.importBlock(imp);
  assert.equal(r.reason, "conflict");
  assert.equal(readFileSync(file(root, "project.json"), "utf8"), edited);
  const again = s.importBlock(imp);
  assert.equal(again.ok, true);
  const pj = JSON.parse(readFileSync(file(root, "project.json"), "utf8"));
  assert.equal(pj.title, "Alpha (renamed by hand)");
  assert.ok(pj.blocks.some(b => b.id === again.block));
});

test("the server's own writes never look like outside edits", t => {
  const root = setup(t);
  const s = openProjects(root);
  const p = s.commit({ kind: "project.create", id: "p1", title: "Beta", set: "new" });
  assert.equal(s.commit({ kind: "canvas.create", id: "c1", project: p.result.project, title: "One" }).result.ok, true);
  assert.equal(s.commit({ kind: "move", id: "x", project: p.result.project, canvas: "nope", block: "T1", expect: null, to: null }).result.reason, "unknown-canvas");
  for (let i = 0; i < 5; i++) assert.equal(s.commit(pinAdd(`a${i}`, `k${i}`, "")).result.ok, true);
  assert.equal(s.importBlock({ id: "i1", project: "alpha", title: "D", entry: "a.html", files: [{ path: "a.html", bytes: new Uint8Array([60, 112, 62]) }] }).ok, true);
  assert.equal(s.commit(pinAdd("a9", "k9", "")).result.ok, true);
});
