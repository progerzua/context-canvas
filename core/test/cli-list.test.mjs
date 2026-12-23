// The agent's read-only CLI views: list (projects and collections with their ids, and the problems) and pins
// (the pins and the revision of a collection). JSON on stdout, empty data, ids made by the CLI, an unknown
// collection, no server, no token in the output, and no revision changed by reading.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../persist/server.mjs";

const run = promisify(execFile);
const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "cli.mjs");
const cli = async (...a) => {
  try { const r = await run(process.execPath, [CLI, ...a]); return { code: 0, out: r.stdout, err: r.stderr }; }
  catch (e) { return { code: e.code, out: e.stdout, err: e.stderr }; }
};
async function setup(t) {
  const base = mkdtempSync(join(tmpdir(), "canvas-cli-list-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "projects");
  mkdirSync(root, { recursive: true });
  const s = await startServer(root);
  t.after(() => s.close());
  return { base, root, s };
}
const noToken = (s, ...outs) => { for (const o of outs) assert.ok(!o.includes(s.token), "the token is never printed"); };

test("list: an empty folder, then the ids the CLI made (transliterated), and pins of a collection", async t => {
  const { root, s } = await setup(t);
  const empty = await cli("list", root);
  assert.equal(empty.code, 0, empty.err);
  assert.deepEqual(JSON.parse(empty.out), { projects: [], problems: [] });
  const p = JSON.parse((await cli("cmd", root, JSON.stringify({ kind: "project.create", id: "p-1", title: "Проба аудиту", set: "new" }))).out);
  const c = JSON.parse((await cli("cmd", root, JSON.stringify({ kind: "canvas.create", id: "c-1", project: p.project, title: "Перша колекція" }))).out);
  const listed = await cli("list", root);
  assert.equal(listed.code, 0);
  assert.deepEqual(JSON.parse(listed.out), {
    projects: [{ id: "proba-audytu", title: "Проба аудиту", canvases: [{ id: "persha-kolektsiia", title: "Перша колекція" }] }], problems: [],
  });
  assert.deepEqual([p.project, c.canvas], ["proba-audytu", "persha-kolektsiia"]);
  // A collection with no pins, then with one; reading changes no revision.
  const none = await cli("pins", root, p.project, c.canvas);
  assert.equal(none.code, 0, none.err);
  assert.deepEqual(JSON.parse(none.out), { project: p.project, collection: c.canvas, rev: 0, pins: [] });
  await cli("cmd", root, JSON.stringify({ kind: "pin.add", id: "pin-1", project: p.project, canvas: c.canvas, pin: { id: "P1", x: 10, y: 20, note: "перевірити" } }));
  const before = s.store.getSnapshot(p.project, c.canvas).rev;
  const one = await cli("pins", root, p.project, c.canvas);
  assert.deepEqual(JSON.parse(one.out), { project: p.project, collection: c.canvas, rev: 1, pins: [{ id: "P1", n: 1, x: 10, y: 20, note: "перевірити" }] });
  await cli("list", root);
  assert.equal(s.store.getSnapshot(p.project, c.canvas).rev, before, "list and pins change nothing");
  noToken(s, empty.out, empty.err, listed.out, listed.err, none.out, one.out, one.err);
});

test("list keeps the problems of a project that could not be opened; pins of an unknown collection is an error", async t => {
  const base = mkdtempSync(join(tmpdir(), "canvas-cli-list-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "projects");
  mkdirSync(join(root, "good"), { recursive: true });
  mkdirSync(join(root, "broken"), { recursive: true });
  writeFileSync(join(root, "good", "project.json"), JSON.stringify({ format: "canvas-project/1", id: "good", title: "Good", canvases: [{ id: "a", title: "A", placements: [] }] }));
  writeFileSync(join(root, "broken", "project.json"), "{ not json");
  const s = await startServer(root);
  t.after(() => s.close());
  const r = await cli("list", root);
  assert.equal(r.code, 0);
  const out = JSON.parse(r.out);
  assert.deepEqual(out.projects.map(p => p.id), ["good"]);
  assert.equal(out.problems.length, 1);
  assert.match(out.problems[0], /broken/);
  const unknown = await cli("pins", root, "good", "nope");
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /cannot read good\/nope: HTTP 404/);
  assert.equal((await cli("pins", root, "good")).code, 2, "the collection is required");
  noToken(s, r.out, r.err, unknown.out, unknown.err);
});

test("no server: no .server.json, or a server that is gone", async t => {
  const base = mkdtempSync(join(tmpdir(), "canvas-cli-list-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "projects");
  mkdirSync(root, { recursive: true });
  const none = await cli("list", root);
  assert.equal(none.code, 1);
  assert.match(none.err, /no server is running/);
  // A lock left by a server killed hard: the port answers nothing.
  const s = await startServer(root);
  const lock = readFileSync(join(root, ".server.json"), "utf8");
  await s.close();
  writeFileSync(join(root, ".server.json"), lock);
  const gone = await cli("pins", root, "p", "c");
  assert.equal(gone.code, 1);
  assert.match(gone.err, /the server does not answer/);
  assert.ok(!gone.err.includes(JSON.parse(lock).token) && !gone.out.includes(JSON.parse(lock).token));
});
