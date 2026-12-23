// The read model of a Collection over the local server (GET /api/collection) and the agent's CLI (read, tour):
// examples/project-shop in a fresh projects folder, no page open.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../persist/server.mjs";
import { createProvenanceReader } from "../persist/node.mjs";

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EX = join(ROOT, "examples");
const CLI = join(ROOT, "core", "cli.mjs");

async function setup(t) {
  const base = mkdtempSync(join(tmpdir(), "canvas-collection-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "projects");
  mkdirSync(join(root, "shop"), { recursive: true });
  const p = JSON.parse(readFileSync(join(EX, "project-shop", "project.json"), "utf8"));
  p.sources.main.repo = join(EX, "fixture", "repo");
  p.imports = p.imports.map(im => ({ ...im, review: join(EX, "project-shop", im.review) }));
  writeFileSync(join(root, "shop", "project.json"), JSON.stringify(p, null, 2));
  const s = await startServer(root);
  t.after(() => s.close());
  return { base, root, s };
}
function request(s, method, path, body, headers = {}) {
  return new Promise((ok, fail) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port: s.port, method, path, headers: {
      host: `127.0.0.1:${s.port}`, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}), ...headers } }, res => {
      let text = "";
      res.on("data", c => { text += c; });
      res.on("end", () => ok({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
    });
    req.on("error", fail);
    req.end(data);
  });
}
const auth = s => ({ authorization: `Bearer ${s.token}` });
const collection = (s, c, headers = auth(s)) => request(s, "GET", `/api/collection?project=shop&canvas=${c}`, undefined, headers);
const cmd = (s, c) => request(s, "POST", "/api/cmd", { cmd: { project: "shop", ...c }, role: "agent", session: "test-1" }, auth(s));
const cli = async (...a) => {
  try { const r = await run(process.execPath, [CLI, ...a]); return { code: 0, out: r.stdout, err: r.stderr }; }
  catch (e) { return { code: e.code, out: e.stdout, err: e.stderr }; }
};
const TOUR = { id: "cents", title: "Центи", steps: [
  { occurrence: "round", block: "money/C1", range: [8, 9], caption: "Округлення." },
  { occurrence: "check", block: "validation/C2", range: [21, 22], caption: "Межа знижки." },
] };

test("GET /api/collection: the read model at the store's revision, behind the same token as the rest of /api", async t => {
  const { s } = await setup(t);
  assert.equal((await collection(s, "investigate", {})).status, 401);
  assert.equal((await collection(s, "investigate", { ...auth(s), origin: "http://evil.example" })).status, 403);
  const r = await collection(s, "investigate");
  assert.equal(r.status, 200);
  assert.equal(r.body.rev, 0);
  assert.deepEqual(r.body.collection.members.map(m => m.block), ["money/C1", "validation/C2", "validation/Q1", "F1", "N1", "L1"]);
  assert.deepEqual(r.body.collection.routes.map(x => x.id), ["money/base", "validation/checks"]);
  assert.equal((await collection(s, "nowhere")).status, 404);
  // A canvas made by a command (not in project.json) is a Collection too.
  const made = await cmd(s, { kind: "canvas.create", id: "mk-1", title: "Нотатки" });
  assert.equal(made.body.result.ok, true);
  const empty = await collection(s, made.body.result.canvas);
  assert.equal(empty.status, 200);
  assert.deepEqual([empty.body.collection.title, empty.body.collection.members, empty.body.collection.routes], ["Нотатки", [], []]);
  // A tour and a move: the revision and the model change together.
  assert.equal((await cmd(s, { kind: "tour.create", id: "t-1", canvas: "investigate", tour: TOUR })).body.result.ok, true);
  assert.equal((await cmd(s, { kind: "move", id: "m-1", canvas: "investigate", block: "F1", expect: null, to: { x: 5, y: 6 } })).body.result.ok, true);
  const after = await collection(s, "investigate");
  assert.equal(after.body.rev, s.store.getSnapshot("shop", "investigate").rev);
  assert.equal(after.body.rev, 2);
  assert.deepEqual(after.body.collection.tours[0].steps.map(x => [x.address.occurrence, x.target.status]), [["round", "on"], ["check", "on"]]);
  assert.deepEqual(after.body.collection.members.find(m => m.block === "F1").manual, { x: 5, y: 6 });
});

test("CLI tour and read: a tour from a file; a block taken off reads off-collection, placed back reads on", async t => {
  const { base, root, s } = await setup(t);
  const file = join(base, "tour.json");
  writeFileSync(file, JSON.stringify(TOUR));
  const made = await cli("tour", root, "shop", "investigate", file);
  assert.equal(made.code, 0, made.err + made.out);
  const out = JSON.parse(made.out);
  assert.equal(out.ok, true);
  assert.match(out.op, /^tour-[0-9a-f]{24}$/);
  const read = async () => { const r = await cli("read", root, "shop", "investigate"); assert.equal(r.code, 0, r.err); return JSON.parse(r.out); };
  assert.deepEqual((await read()).collection.tours[0].steps.map(x => x.target.status), ["on", "on"]);
  assert.equal((await cli("cmd", root, JSON.stringify({ kind: "unplace", id: "u-1", project: "shop", canvas: "investigate", block: "money/C1" }))).code, 0);
  const off = await read();
  assert.deepEqual(off.collection.tours[0].steps.map(x => [x.address.occurrence, x.target.status, x.target.range]), [["round", "off-collection", { a: 8, b: 9 }], ["check", "on", { a: 21, b: 22 }]]);
  assert.deepEqual(off.collection.routes.map(x => x.id), ["validation/checks"], "money/base hides with its last member");
  assert.equal((await cli("cmd", root, JSON.stringify({ kind: "place", id: "p-1", project: "shop", canvas: "investigate", block: "money/C1" }))).code, 0);
  const back = await read();
  assert.deepEqual(back.collection.tours[0].steps.map(x => x.target.status), ["on", "on"]);
  assert.equal(back.collection.members.at(-1).block, "money/C1", "the returned block comes last");
  for (const r of [made]) assert.ok(!r.out.includes(s.token) && !r.err.includes(s.token), "the token is never printed");
});

test("CLI tour: the same file after the tour was removed creates it again; a retry with the tour in place says so and sends nothing", async t => {
  const { base, root, s } = await setup(t);
  const file = join(base, "tour.json");
  writeFileSync(file, JSON.stringify(TOUR));
  const first = JSON.parse((await cli("tour", root, "shop", "investigate", file)).out);
  assert.equal(first.ok, true);
  const rev1 = s.store.getSnapshot("shop", "investigate").rev;
  // The same file again, the tour in place (a retry after a lost answer): nothing is sent, and the output says why.
  const again = await cli("tour", root, "shop", "investigate", file);
  assert.equal(again.code, 0);
  assert.deepEqual([JSON.parse(again.out).ok, JSON.parse(again.out).already], [true, true]);
  assert.equal(s.store.getSnapshot("shop", "investigate").rev, rev1, "nothing was applied");
  // The same content in another key order is the same tour.
  writeFileSync(file, JSON.stringify({ steps: TOUR.steps.map(x => Object.fromEntries(Object.entries(x).reverse())), title: TOUR.title, id: TOUR.id }));
  assert.equal(JSON.parse((await cli("tour", root, "shop", "investigate", file)).out).already, true);
  // Remove it, then the same file: a new create, not the stored answer of the first.
  const rm = await cli("cmd", root, JSON.stringify({ kind: "tour.remove", id: "rm-1", project: "shop", canvas: "investigate", tour: "cents", expect: TOUR }));
  assert.equal(rm.code, 0, rm.out);
  assert.deepEqual(s.store.getSnapshot("shop", "investigate").tours, []);
  const third = await cli("tour", root, "shop", "investigate", file);
  assert.equal(third.code, 0, third.out);
  const out = JSON.parse(third.out);
  assert.equal(out.ok, true);
  assert.equal(out.already, undefined);
  assert.notEqual(out.op, first.op);
  assert.ok(out.rev > rev1 + 1, "applied now, not answered from before");
  assert.deepEqual(s.store.getSnapshot("shop", "investigate").tours, [TOUR], "the tour is there again");
  // A different tour with the id in use: an honest refusal.
  writeFileSync(file, JSON.stringify({ ...TOUR, title: "Інша назва" }));
  const clash = await cli("tour", root, "shop", "investigate", file);
  assert.equal(clash.code, 1);
  assert.equal(JSON.parse(clash.out).reason, "duplicate-tour");
  // An explicit --op is used as given.
  writeFileSync(file, JSON.stringify({ ...TOUR, id: "second" }));
  assert.equal(JSON.parse((await cli("tour", root, "shop", "investigate", file, "--op", "my-op-1")).out).op, "my-op-1");
});

test("GET /api/collection: provenance of every block — the full SHA of the head now, no code read, an unresolved head says so", async t => {
  const { s } = await setup(t);
  const r = await collection(s, "investigate");
  const v2 = (await run("git", ["-C", join(EX, "fixture", "repo"), "rev-parse", "v2^{commit}"])).stdout.trim();
  assert.deepEqual(r.body.provenance["money/C1"], { ok: true, value: { namespace: "money", sourceId: "main", path: "shop/pricing.py", sha: v2 } });
  assert.deepEqual(r.body.provenance.F1, { ok: true, value: { namespace: "", sourceId: "main", path: "shop/cart.py", sha: v2 } });
  assert.deepEqual(r.body.provenance.L1, { ok: true, value: { namespace: "", sourceId: null, path: "", sha: null } }, "inline text: no git");
  assert.equal(r.body.provenance.N1.value.sha, null);

  // A project of its own repository: the head moves, a file is missing, the head stops resolving.
  const base = mkdtempSync(join(tmpdir(), "canvas-provenance-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const repo = join(base, "repo");
  mkdirSync(repo);
  const env = { ...process.env, GIT_AUTHOR_NAME: "F", GIT_AUTHOR_EMAIL: "f@example.invalid", GIT_COMMITTER_NAME: "F", GIT_COMMITTER_EMAIL: "f@example.invalid" };
  const git = (...a) => run("git", ["-C", repo, "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", ...a], { env });
  await git("init", "-q");
  writeFileSync(join(repo, "a.py"), "one\ntwo\n");
  await git("add", "-A"); await git("commit", "-q", "-m", "one");
  const root = join(base, "projects");
  mkdirSync(join(root, "own"), { recursive: true });
  const write = head => writeFileSync(join(root, "own", "project.json"), JSON.stringify({
    format: "canvas-project/1", id: "own", title: "own", sources: { main: { repo, head } },
    // gone.py is in no commit: reading the code would fail; the origin needs none of it.
    blocks: [{ id: "C1", kind: "code", path: "a.py", lines: [[1, 2]] }, { id: "G1", kind: "code", path: "gone.py", lines: [[1, 1]] }],
    canvases: [{ id: "c", title: "c", placements: ["C1", "G1"] }],
  }));
  write("main");
  const s2 = await startServer(root);
  t.after(() => s2.close());
  const get = async () => (await request(s2, "GET", "/api/collection?project=own&canvas=c", undefined, auth(s2))).body;
  const first = await get();
  const sha1 = (await git("rev-parse", "HEAD")).stdout.trim();
  assert.equal(first.provenance.C1.value.sha, sha1);
  assert.deepEqual(first.provenance.G1, { ok: true, value: { namespace: "", sourceId: "main", path: "gone.py", sha: sha1 } }, "no code was read");
  assert.deepEqual(await get(), first, "the same while nothing moved");
  await git("commit", "-q", "--allow-empty", "-m", "two");
  const sha2 = (await git("rev-parse", "HEAD")).stdout.trim();
  assert.notEqual(sha2, sha1);
  assert.equal((await get()).provenance.C1.value.sha, sha2, "the branch moved: the new head, not a kept one");
  write("no-such-ref");
  const lost = await get();
  assert.equal(lost.collection.members.length, 2, "the collection still reads");
  assert.equal(lost.provenance.C1.ok, false);
  assert.match(lost.provenance.C1.errors[0], /full commit/);
});

test("GET /api/collection: a model read just before an import is read once more, not answered with an error", async t => {
  const base = mkdtempSync(join(tmpdir(), "canvas-race-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "projects");
  mkdirSync(join(root, "own"), { recursive: true });
  const project = blocks => ({
    format: "canvas-project/1", id: "own", title: "own",
    blocks: blocks.map(id => ({ id, kind: "text", content: id })),
    canvases: [{ id: "c", title: "c", placements: blocks }],
  });
  // On disk (and in the store): T1 and T2. The first read sees the description from before T2 came.
  writeFileSync(join(root, "own", "project.json"), JSON.stringify(project(["T1", "T2"])));
  const old = join(base, "old.json");
  writeFileSync(old, JSON.stringify(project(["T1"])));
  const real = createProvenanceReader();
  let calls = 0, stale = 1;
  const s = await startServer(root, { provenanceReader: file => real(++calls <= stale ? old : file) });
  t.after(() => s.close());
  const r = await request(s, "GET", "/api/collection?project=own&canvas=c", undefined, auth(s));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.collection.members.map(m => m.block), ["T1", "T2"]);
  assert.deepEqual(Object.keys(r.body.provenance), ["T1", "T2"]);
  assert.equal(calls, 2);
  // Still behind after the second read: an honest error, no loop.
  calls = 0; stale = 99;
  const again = await request(s, "GET", "/api/collection?project=own&canvas=c", undefined, auth(s));
  assert.equal(again.status, 500);
  assert.equal(calls, 2);
});
