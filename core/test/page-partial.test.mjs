// GET /api/page when one git source of a project does not resolve (a deleted branch, a moved repository): the
// project still opens, the other source's blocks have their lines and full SHA, the broken source's blocks say why,
// the canvas's tours are whole, /api/collection answers as before, and the static (strict) load still fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../persist/server.mjs";
import { loadProject } from "../lib/project.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURE = join(ROOT, "examples", "fixture", "repo");

function request(s, method, path, body) {
  return new Promise((ok, fail) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port: s.port, method, path, headers: {
      host: `127.0.0.1:${s.port}`, authorization: `Bearer ${s.token}`,
      ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) } }, res => {
      let text = "";
      res.on("data", c => { text += c; });
      res.on("end", () => ok({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
    });
    req.on("error", fail);
    req.end(data);
  });
}

test("one git head that does not resolve: /api/page opens the project, its blocks say why, the rest reads whole", async t => {
  const base = mkdtempSync(join(tmpdir(), "canvas-partial-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "projects");
  mkdirSync(join(root, "two"), { recursive: true });
  const file = join(root, "two", "project.json");
  writeFileSync(file, JSON.stringify({
    format: "canvas-project/1", id: "two", title: "two",
    sources: { main: { repo: FIXTURE, head: "v2" }, gone: { repo: FIXTURE, head: "deleted-branch" } },
    blocks: [
      { id: "C1", kind: "code", source: "main", path: "shop/pricing.py", lines: [[8, 13]] },
      { id: "B1", kind: "code", source: "gone", path: "shop/cart.py", lines: [[1, 5]] },
      { id: "E1", kind: "explain", title: "Чому", html: "<p>Пояснення.</p>" },
    ],
    canvases: [{ id: "c", title: "c", placements: ["C1", "B1", "E1"] }],
  }));
  const s = await startServer(root);
  t.after(() => s.close());

  // A tour over all three, made before the page is read.
  const tour = { id: "walk", title: "Маршрут", steps: [
    { occurrence: "one", block: "C1", range: [8, 9], caption: "Здорове джерело." },
    { occurrence: "two", block: "B1", caption: "Блок битого джерела." },
    { occurrence: "three", block: "E1", caption: "Пояснення." },
  ] };
  const made = await request(s, "POST", "/api/cmd", { cmd: { kind: "tour.create", id: "t-1", project: "two", canvas: "c", tour }, role: "agent", session: "test-1" });
  assert.equal(made.body.result.ok, true, JSON.stringify(made.body));

  const page = await request(s, "GET", "/api/page?project=two");
  assert.equal(page.status, 200, JSON.stringify(page.body));
  const by = Object.fromEntries(page.body.data.blocks.map(b => [b.id, b]));
  const v2 = execFileSync("git", ["-C", FIXTURE, "rev-parse", "v2^{commit}"], { encoding: "utf8" }).trim();
  assert.deepEqual(by.C1.segments.flatMap(x => x.lines.map(l => l.n)), [8, 9, 10, 11, 12, 13], "the healthy source has its lines");
  assert.equal(by.C1.provenance.sha, v2);
  assert.equal(by.C1.unavailable, undefined);
  assert.deepEqual([by.B1.segments, by.B1.provenance], [[], null], "the broken source: no lines, no origin");
  assert.equal(typeof by.B1.unavailable?.reason, "string");
  assert.match(by.B1.unavailable.message, /deleted-branch/, "the reason names what failed");
  assert.equal(by.E1.unavailable, undefined, "an explanation reads as before");
  assert.match(by.E1.html, /Пояснення/);

  // The tour is whole; /api/collection is what it was (resolve:false): C1 has its origin, B1 an error entry.
  assert.deepEqual(s.store.getSnapshot("two", "c").tours, [tour]);
  const col = await request(s, "GET", "/api/collection?project=two&canvas=c");
  assert.equal(col.status, 200);
  assert.deepEqual(col.body.collection.tours[0].steps.map(x => [x.address.occurrence, x.target.status]), [["one", "on"], ["two", "on"], ["three", "on"]]);
  assert.equal(col.body.provenance.C1.value.sha, v2);
  assert.equal(col.body.provenance.B1.ok, false);

  // The static build reads strictly: the same description still fails, with the same source named.
  const strict = loadProject(file, { resolve: true });
  assert.equal(strict.model, null);
  assert.ok(strict.errors.some(e => /deleted-branch/.test(e)), strict.errors.join("\n"));
});

test("a file or range that no longer matches the commit keeps the project open; a broken description is still a 500", async t => {
  const base = mkdtempSync(join(tmpdir(), "canvas-partial-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "projects");
  mkdirSync(join(root, "bad"), { recursive: true });
  const file = join(root, "bad", "project.json");
  const good = { format: "canvas-project/1", id: "bad", title: "bad", sources: { main: { repo: FIXTURE, head: "v2" } },
    blocks: [{ id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 9]] }, { id: "E1", kind: "explain", title: "E", html: "<p>e</p>" }],
    canvases: [{ id: "c", title: "c", placements: ["C1", "E1"] }] };
  const withC1 = c1 => JSON.stringify({ ...good, blocks: [{ ...good.blocks[0], ...c1 }, good.blocks[1]] });
  writeFileSync(file, JSON.stringify(good));
  const s = await startServer(root);
  t.after(() => s.close());
  const tour = { id: "walk", title: "Маршрут", steps: [{ occurrence: "one", block: "C1", range: [8, 9], caption: "C1." }, { occurrence: "two", block: "E1", caption: "E1." }] };
  assert.equal((await request(s, "POST", "/api/cmd", { cmd: { kind: "tour.create", id: "t-1", project: "bad", canvas: "c", tour }, role: "agent", session: "test-1" })).body.result.ok, true);
  assert.equal((await request(s, "GET", "/api/page?project=bad")).status, 200);
  const page = async () => {
    const r = await request(s, "GET", "/api/page?project=bad");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return Object.fromEntries(r.body.data.blocks.map(b => [b.id, b]));
  };

  // Lines past the end of the file at this commit (a rebase shortened it): the block says so, the rest reads.
  writeFileSync(file, withC1({ lines: [[8, 999]] }));
  const short = await page();
  assert.equal(short.C1.unavailable?.reason, "incomplete-range");
  assert.match(short.C1.unavailable.message, /past the end/);
  assert.deepEqual([short.C1.segments, short.C1.provenance], [[], null]);
  assert.equal(short.E1.unavailable, undefined);
  assert.deepEqual(s.store.getSnapshot("bad", "c").tours, [tour], "the tour is whole");
  // The static build reads strictly: the same description still fails on the same range.
  const strict = loadProject(file, { resolve: true });
  assert.equal(strict.model, null);
  assert.ok(strict.errors.some(e => /past the end/.test(e)), strict.errors.join("\n"));

  // The file is gone at this commit (a rename): unavailable-address, the rest reads.
  writeFileSync(file, withC1({ path: "shop/renamed.py" }));
  const gone = await page();
  assert.equal(gone.C1.unavailable?.reason, "unavailable-address");
  assert.match(gone.C1.unavailable.message, /renamed\.py/);
  assert.equal(gone.E1.unavailable, undefined);
  assert.deepEqual(s.store.getSnapshot("bad", "c").tours, [tour]);

  // A broken description (a placement of no block) is not a source failure: still the page's error.
  writeFileSync(file, JSON.stringify({ ...good, canvases: [{ id: "c", title: "c", placements: ["C1", "E1", "Z9"] }] }));
  const broken = await request(s, "GET", "/api/page?project=bad");
  assert.equal(broken.status, 500);
  assert.match(JSON.stringify(broken.body.details), /Z9/);
  // An unknown field of the description too.
  writeFileSync(file, JSON.stringify({ ...good, extra: true }));
  const unknown = await request(s, "GET", "/api/page?project=bad");
  assert.equal(unknown.status, 500);
  assert.match(JSON.stringify(unknown.body.details), /unknown field/);
  // And broken JSON too.
  writeFileSync(file, "{ not json");
  assert.equal((await request(s, "GET", "/api/page?project=bad")).status, 500);
});
