// Importing an agent's material as a block (core/persist disk store): copy into blocks/<id>/, the block in
// project.json, the answer recorded only after both; retries finish a half-done import; a failed replacement leaves
// the previous block readable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFs, openProjects } from "../persist/node.mjs";

const PROJECT = {
  format: "canvas-project/1", id: "alpha", title: "Alpha",
  blocks: [{ id: "T1", kind: "text", content: "a" }],
  canvases: [{ id: "main", title: "Main", placements: ["T1"] }],
};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const enc = s => new TextEncoder().encode(s);
const material = (html = '<h1>Аналіз</h1><img src="img/chart.png">', extra = []) => [
  { path: "index.html", bytes: enc(html) }, { path: "img/chart.png", bytes: PNG }, ...extra,
];
const imp = (id, more = {}) => ({ id, project: "alpha", title: "Аналіз агента", entry: "index.html", files: material(), ...more });

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "canvas-import-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "alpha"));
  writeFileSync(join(root, "alpha", "project.json"), JSON.stringify(PROJECT, null, 2));
  return root;
}
const pj = root => JSON.parse(readFileSync(join(root, "alpha", "project.json"), "utf8"));
const blockDirs = root => (existsSync(join(root, "alpha", "blocks")) ? readdirSync(join(root, "alpha", "blocks")).sort() : []);
/** nodeFs whose rename fails while `when(from, to)` says so. */
const failing = when => ({ ...nodeFs, rename(a, b) { if (when.fn && when.fn(a, b)) throw new Error("crash"); nodeFs.rename(a, b); } });

test("an import copies the material, adds the block, and it can be placed; a reopen sees it", t => {
  const root = setup(t);
  const s = openProjects(root);
  const r = s.importBlock(imp("i1"));
  assert.deepEqual(r, { ok: true, kind: "block.import", id: "i1", project: "alpha", block: "E1", updated: false });
  assert.deepEqual(readFileSync(join(root, "alpha", "blocks", "E1", "img", "chart.png")), Buffer.from(PNG));
  assert.deepEqual(pj(root).blocks.at(-1), { id: "E1", kind: "explain", title: "Аналіз агента", file: "blocks/E1/index.html" });
  assert.ok(s.getCatalog().sets.alpha.includes("E1"));
  assert.equal(s.commit({ kind: "place", id: "p1", project: "alpha", canvas: "main", block: "E1", to: { x: 10, y: 10 } }).result.ok, true);
  const again = openProjects(root);
  assert.deepEqual(again.problems, []);
  assert.deepEqual(again.getSnapshot("alpha", "main").placements.E1, { manual: { x: 10, y: 10 } });
  assert.deepEqual(blockDirs(root), ["E1"]);
});

test("a retry gives the same answer and makes nothing twice, also after a restart; another payload is id-reused", t => {
  const root = setup(t);
  const first = openProjects(root).importBlock(imp("i1"));
  const before = readFileSync(join(root, "alpha", "project.json"), "utf8");
  const s = openProjects(root);
  assert.deepEqual(s.importBlock(imp("i1")), first);
  assert.equal(readFileSync(join(root, "alpha", "project.json"), "utf8"), before);
  assert.deepEqual(blockDirs(root), ["E1"]);
  assert.equal(s.importBlock(imp("i1", { title: "інше" })).reason, "id-reused");
  assert.equal(s.importBlock(imp("i2")).block, "E2", "a new id makes a new block");
});

test("paths that leave the folder, hidden files and case collisions are refused; nothing is written", t => {
  const root = setup(t);
  const s = openProjects(root);
  for (const path of ["../x.html", "a/../../b", "/abs.html", ".env", "a/.git/config", "a\\b", ""]) {
    const r = s.importBlock(imp("bad", { files: material(undefined, [{ path, bytes: enc("x") }]) }));
    assert.equal(r.reason, "bad-command", path);
  }
  assert.equal(s.importBlock(imp("bad", { files: material(undefined, [{ path: "IMG/chart.png", bytes: PNG }]) })).reason, "bad-command");
  assert.equal(s.importBlock(imp("bad", { entry: "missing.html" })).reason, "bad-command");
  assert.deepEqual(blockDirs(root), []);
  assert.deepEqual(pj(root), PROJECT);
});

test("an update keeps the id and replaces the copy; a block written by hand is never replaced", t => {
  const root = setup(t);
  const s = openProjects(root);
  s.importBlock(imp("i1"));
  const u = s.importBlock(imp("i2", { block: "E1", title: "Аналіз v2", files: [{ path: "index.html", bytes: enc("<p>v2</p>") }] }));
  assert.equal(u.ok && u.updated, true);
  assert.equal(readFileSync(join(root, "alpha", "blocks", "E1", "index.html"), "utf8"), "<p>v2</p>");
  assert.ok(!existsSync(join(root, "alpha", "blocks", "E1", "img")), "the old copy is gone, not merged");
  assert.equal(pj(root).blocks.filter(b => b.id === "E1").length, 1);
  const hand = s.importBlock(imp("i3", { block: "T1" }));
  assert.equal(hand.reason, "not-importable");
  assert.deepEqual(pj(root).blocks[0], PROJECT.blocks[0]);
});

test("material the project rules refuse is not published: the previous copy stays as it was", t => {
  const root = setup(t);
  const s = openProjects(root);
  s.importBlock(imp("i1"));
  const bad = s.importBlock(imp("i2", { block: "E1", files: [{ path: "index.html", bytes: enc("<p>see [[Z9]]</p>") }] }));
  assert.equal(bad.reason, "invalid");
  assert.match(bad.message, /Z9/);
  assert.match(readFileSync(join(root, "alpha", "blocks", "E1", "index.html"), "utf8"), /Аналіз/);
  assert.deepEqual(blockDirs(root), ["E1"]);
  assert.deepEqual(openProjects(root).problems, []);
});

test("a crash after the copy is published, before project.json: the retry finishes the import once", t => {
  const root = setup(t);
  const when = { fn: (a, b) => b.endsWith("/alpha/project.json") };
  const s = openProjects(root, { fs: failing(when) });
  assert.equal(s.importBlock(imp("i1")).reason, "storage");
  assert.deepEqual(blockDirs(root), ["E1"], "the copy is there");
  assert.ok(!pj(root).blocks.some(b => b.id === "E1"), "but not yet a block of the project");
  when.fn = null;
  const r = openProjects(root).importBlock(imp("i1"));
  assert.equal(r.ok, true);
  assert.equal(r.block, "E1");
  assert.deepEqual(blockDirs(root), ["E1"]);
  assert.equal(pj(root).blocks.filter(b => b.id === "E1").length, 1);
});

test("a crash after project.json, before the answer is recorded: the retry records it without a second block", t => {
  const root = setup(t);
  const when = { fn: (a, b) => b.endsWith("/alpha/.store.json") };
  const s = openProjects(root, { fs: failing(when) });
  assert.equal(s.importBlock(imp("i1")).reason, "unrecorded", "applied (past project.json), only the answer is missing");
  assert.ok(pj(root).blocks.some(b => b.id === "E1"));
  when.fn = null;
  const before = readFileSync(join(root, "alpha", "project.json"), "utf8");
  const r = openProjects(root).importBlock(imp("i1"));
  assert.equal(r.ok && r.block, "E1");
  assert.equal(readFileSync(join(root, "alpha", "project.json"), "utf8"), before);
  assert.deepEqual(openProjects(root).importBlock(imp("i1")), r);
});

test("a failed replacement leaves the previous block readable, at once and after a crash", t => {
  const root = setup(t);
  openProjects(root).importBlock(imp("i1"));
  const v2 = imp("i2", { block: "E1", files: [{ path: "index.html", bytes: enc("<p>v2</p>") }] });
  // (a) The old copy is set aside, the new one fails to take its place: the store reads the folder again at once.
  const when = { fn: (a, b) => a.includes("/.tmp-") && b.endsWith("/blocks/E1") };
  const s = openProjects(root, { fs: failing(when) });
  assert.equal(s.importBlock(v2).reason, "storage");
  assert.match(readFileSync(join(root, "alpha", "blocks", "E1", "index.html"), "utf8"), /Аналіз/, "the previous copy is back");
  assert.deepEqual(blockDirs(root), ["E1"]);
  // (b) The process died at that moment: the copy is set aside and the new one is a temp folder.
  const b = join(root, "alpha", "blocks");
  nodeFs.rename(join(b, "E1"), join(b, ".old-E1-dead"));
  mkdirSync(join(b, ".tmp-dead-E1"));
  writeFileSync(join(b, ".tmp-dead-E1", "index.html"), "<p>half</p>");
  when.fn = null;
  const r = openProjects(root);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(blockDirs(root), ["E1"]);
  assert.match(readFileSync(join(b, "E1", "index.html"), "utf8"), /Аналіз/);
  // The retry then replaces it for real.
  assert.equal(r.importBlock(v2).ok, true);
  assert.equal(readFileSync(join(b, "E1", "index.html"), "utf8"), "<p>v2</p>");
  assert.deepEqual(blockDirs(root), ["E1"]);
});

test("a replacement whose project.json write fails puts the previous copy back; the project opens; the retry finishes", t => {
  const root = setup(t);
  openProjects(root).importBlock(imp("i1"));
  const v2 = imp("i2", { block: "E1", title: "v2", entry: "main.html", files: [{ path: "main.html", bytes: enc("<p>v2</p>") }] });
  const when = { fn: (a, b) => b.endsWith("/alpha/project.json") };
  const s = openProjects(root, { fs: failing(when) });
  assert.equal(s.importBlock(v2).reason, "storage");
  assert.match(readFileSync(join(root, "alpha", "blocks", "E1", "index.html"), "utf8"), /Аналіз/, "the previous copy is readable");
  assert.ok(!existsSync(join(root, "alpha", "blocks", "E1", "main.html")));
  assert.deepEqual(blockDirs(root), ["E1"]);
  assert.deepEqual(s.problems, []);
  when.fn = null;
  const r = openProjects(root);
  assert.deepEqual(r.problems, []);
  assert.equal(r.importBlock(v2).ok, true);
  assert.equal(pj(root).blocks.find(b => b.id === "E1").file, "blocks/E1/main.html");
  assert.equal(readFileSync(join(root, "alpha", "blocks", "E1", "main.html"), "utf8"), "<p>v2</p>");
  assert.deepEqual(blockDirs(root), ["E1"]);
});

test("after a crash between the swap and project.json, open keeps whichever copy project.json names", t => {
  const root = setup(t);
  openProjects(root).importBlock(imp("i1"));
  const b = join(root, "alpha", "blocks");
  const crashState = () => {
    nodeFs.rename(join(b, "E1"), join(b, ".old-E1-dead"));
    mkdirSync(join(b, "E1"));
    writeFileSync(join(b, "E1", "main.html"), "<p>v2</p>");
    writeFileSync(join(b, "E1", ".import.json"), JSON.stringify({ format: "canvas-import/1", op: "i2", fp: "x", title: "v2", entry: "main.html" }));
  };
  // (a) project.json still names the old copy: it comes back.
  crashState();
  assert.deepEqual(openProjects(root).problems, []);
  assert.ok(existsSync(join(b, "E1", "index.html")) && !existsSync(join(b, "E1", "main.html")));
  assert.deepEqual(blockDirs(root), ["E1"]);
  // (b) project.json already names the new copy: it stays, the old one goes.
  crashState();
  const p = pj(root);
  p.blocks = p.blocks.map(x => (x.id === "E1" ? { id: "E1", kind: "explain", title: "v2", file: "blocks/E1/main.html" } : x));
  writeFileSync(join(root, "alpha", "project.json"), JSON.stringify(p, null, 2));
  assert.deepEqual(openProjects(root).problems, []);
  assert.ok(existsSync(join(b, "E1", "main.html")));
  assert.deepEqual(blockDirs(root), ["E1"]);
});

// ── Recovery around the commit point of a replacement (project.json naming the new copy) ──
/** nodeFs with one-shot faults: syncDir of a folder, rename onto a path, remove of a path. */
function faults() {
  const f = { syncAfterPj: false, renamePj: false, store: false, removeOld: false };
  let pjRenamed = false;
  const fs = {
    ...nodeFs,
    rename(a, b) {
      if (f.renamePj && b.endsWith("/alpha/project.json")) { f.renamePj = false; throw new Error("EIO rename"); }
      if (f.store && b.endsWith("/alpha/.store.json")) { f.store = false; throw new Error("ENOSPC"); }
      nodeFs.rename(a, b);
      if (b.endsWith("/alpha/project.json")) pjRenamed = true;
    },
    syncDir(p) {
      if (f.syncAfterPj && pjRenamed && p.endsWith("/alpha")) { f.syncAfterPj = false; pjRenamed = false; throw new Error("EIO fsync"); }
      nodeFs.syncDir(p);
    },
    remove(p) {
      if (f.removeOld && /\/blocks\/\.old-E1-/.test(p)) { f.removeOld = false; throw new Error("EBUSY"); }
      nodeFs.remove(p);
    },
  };
  return { f, fs };
}
const v2main = imp("i2", { block: "E1", title: "v2", entry: "main.html", files: [{ path: "main.html", bytes: enc("<p>v2</p>") }] });
const v2same = imp("i2", { block: "E1", title: "v2", files: [{ path: "index.html", bytes: enc("<p>v2 same entry</p>") }] });
/** The project opens, the file project.json names exists with this content, one E1, no E2, no leftovers. */
function consistent(root, s, file, content) {
  assert.deepEqual(s.problems, []);
  const e1 = pj(root).blocks.filter(b => b.id === "E1");
  assert.equal(e1.length, 1);
  assert.equal(e1[0].file, file);
  assert.equal(readFileSync(join(root, "alpha", file), "utf8"), content);
  assert.deepEqual(blockDirs(root), ["E1"]);
}
const OLD = '<h1>Аналіз</h1><img src="img/chart.png">';

for (const [name, req, file, content] of [
  ["a) fsync fails after project.json is renamed, the entry changes", v2main, "blocks/E1/main.html", "<p>v2</p>"],
  ["b) fsync fails after project.json is renamed, the same entry", v2same, "blocks/E1/index.html", "<p>v2 same entry</p>"],
]) {
  test(`${name}: past the commit point the new copy stays; the answer says applied, not stored; the retry records it`, t => {
    const root = setup(t);
    openProjects(root).importBlock(imp("i1"));
    const { f, fs } = faults();
    const s = openProjects(root, { fs });
    f.syncAfterPj = true;
    const r = s.importBlock(req);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "unrecorded", JSON.stringify(r));
    consistent(root, s, file, content);
    const again = s.importBlock(req);
    assert.equal(again.ok && again.block, "E1");
    consistent(root, s, file, content);
    const reopened = openProjects(root);
    consistent(root, reopened, file, content);
    assert.deepEqual(reopened.importBlock(req), again);
  });
}

test("c) the answer cannot be stored after project.json: the new copy is kept (no data loss), the retry records it", t => {
  const root = setup(t);
  openProjects(root).importBlock(imp("i1"));
  const { f, fs } = faults();
  const s = openProjects(root, { fs });
  f.store = true;
  const r = s.importBlock(v2main);
  assert.equal(r.reason, "unrecorded", JSON.stringify(r));
  consistent(root, s, "blocks/E1/main.html", "<p>v2</p>");
  consistent(root, openProjects(root), "blocks/E1/main.html", "<p>v2</p>");
  const again = openProjects(root).importBlock(v2main);
  assert.equal(again.ok && again.block, "E1");
  consistent(root, openProjects(root), "blocks/E1/main.html", "<p>v2</p>");
});

test("d) project.json cannot be renamed (before the commit point): the old copy and the old project.json stay", t => {
  const root = setup(t);
  openProjects(root).importBlock(imp("i1"));
  const before = readFileSync(join(root, "alpha", "project.json"), "utf8");
  const { f, fs } = faults();
  const s = openProjects(root, { fs });
  f.renamePj = true;
  assert.equal(s.importBlock(v2main).reason, "storage");
  assert.equal(readFileSync(join(root, "alpha", "project.json"), "utf8"), before);
  consistent(root, s, "blocks/E1/index.html", OLD);
  consistent(root, openProjects(root), "blocks/E1/index.html", OLD);
  const again = openProjects(root).importBlock(v2main);
  assert.equal(again.ok && again.block, "E1");
  consistent(root, openProjects(root), "blocks/E1/main.html", "<p>v2</p>");
});

test("e) the old copy cannot be removed: the new one stays, the old one goes on the next open", t => {
  const root = setup(t);
  openProjects(root).importBlock(imp("i1"));
  const { f, fs } = faults();
  const s = openProjects(root, { fs });
  f.removeOld = true;
  const r = s.importBlock(v2main);
  assert.equal(r.ok && r.block, "E1");
  consistent(root, s, "blocks/E1/main.html", "<p>v2</p>");   // the re-read after the answer already settled it
  const reopened = openProjects(root);
  consistent(root, reopened, "blocks/E1/main.html", "<p>v2</p>");
  assert.deepEqual(reopened.importBlock(v2main), r);
});

test("P14: after an unrecorded answer the same op with other material is id-reused and changes nothing; the same op then records", t => {
  const root = setup(t);
  openProjects(root).importBlock(imp("i1"));
  const { f, fs } = faults();
  const s = openProjects(root, { fs });
  f.store = true;
  assert.equal(s.importBlock(v2main).reason, "unrecorded");
  const before = readFileSync(join(root, "alpha", "project.json"), "utf8");
  for (const other of [
    { ...v2main, files: [{ path: "main.html", bytes: enc("<p>something else</p>") }] },
    { ...v2main, title: "another title" },
    { ...v2main, entry: "other.html", files: [{ path: "other.html", bytes: enc("<p>v2</p>") }] },
  ]) {
    const r = s.importBlock(other);
    assert.equal(r.reason, "id-reused", JSON.stringify(r));
    assert.equal(readFileSync(join(root, "alpha", "project.json"), "utf8"), before);
    consistent(root, s, "blocks/E1/main.html", "<p>v2</p>");
  }
  const ok = s.importBlock(v2main);
  assert.equal(ok.ok && ok.block, "E1");
  assert.deepEqual(openProjects(root).importBlock(v2main), ok);
  consistent(root, openProjects(root), "blocks/E1/main.html", "<p>v2</p>");
});
