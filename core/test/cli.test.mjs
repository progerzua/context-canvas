// The agent's CLI (core/cli.mjs) against a running server: import a folder with an image, place it, remove the
// original, open the copy in its sandbox; a command on a closed canvas; refusals.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../persist/server.mjs";

const run = promisify(execFile);
const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "cli.mjs");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7]);

async function setup(t) {
  const base = mkdtempSync(join(tmpdir(), "canvas-cli-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "projects");
  mkdirSync(join(root, "alpha"), { recursive: true });
  writeFileSync(join(root, "alpha", "project.json"), JSON.stringify({ format: "canvas-project/1", id: "alpha", title: "Alpha",
    blocks: [{ id: "T1", kind: "text", content: "a" }],
    canvases: [{ id: "main", title: "Main", placements: ["T1"] }, { id: "side", title: "Side", placements: ["T1"] }] }));
  const mat = join(base, "agent-work", "analysis");
  mkdirSync(join(mat, "img"), { recursive: true });
  writeFileSync(join(mat, "index.html"), '<h1>Аналіз</h1><img src="img/chart.png"><script>document.title = "ran"</script>');
  writeFileSync(join(mat, "img", "chart.png"), PNG);
  writeFileSync(join(mat, ".notes"), "private scratch");
  const s = await startServer(root);
  t.after(() => s.close());
  return { base, root, mat, s };
}
const cli = async (...a) => {
  try { const r = await run(process.execPath, [CLI, ...a]); return { code: 0, out: r.stdout, err: r.stderr }; }
  catch (e) { return { code: e.code, out: e.stdout, err: e.stderr }; }
};
function get(s, path, headers = {}) {
  return new Promise((ok, fail) => {
    http.get({ host: "127.0.0.1", port: s.port, path, headers: { host: `127.0.0.1:${s.port}`, ...headers } }, res => {
      const parts = [];
      res.on("data", c => parts.push(c));
      res.on("end", () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    }).on("error", fail);
  });
}

test("import a folder with an image, place it; after the original is removed the copy still opens, sandboxed", async t => {
  const { root, mat, s, base } = await setup(t);
  const r = await cli("import", root, "alpha", mat, "--title", "Аналіз", "--canvas", "main", "--x", "100", "--y", "50", "--op", "op-1");
  assert.equal(r.code, 0, r.err);
  const out = JSON.parse(r.out);
  assert.equal(out.ok, true);
  assert.equal(out.block, "E1");
  assert.deepEqual(out.skipped, [".notes"]);
  assert.equal(out.place.ok, true);
  assert.ok(!r.out.includes(s.token) && !r.err.includes(s.token), "the token is never printed");
  assert.deepEqual(s.store.getSnapshot("alpha", "main").placements.E1, { manual: { x: 100, y: 50 } });
  assert.ok(!existsSync(join(root, "alpha", "blocks", "E1", ".notes")));

  rmSync(join(base, "agent-work"), { recursive: true });
  const page = await get(s, "/api/page?project=alpha", { authorization: `Bearer ${s.token}` });
  const data = JSON.parse(page.body).data;
  const e1 = data.blocks.find(b => b.id === "E1");
  const src = /src="([^"]+)"/.exec(e1.html)?.[1];
  assert.match(e1.html, /^<iframe [^>]*sandbox="allow-scripts allow-popups"/);
  assert.ok(!e1.html.includes("<script>"), "the agent's HTML is not in the page");
  const doc = await get(s, src);
  assert.equal(doc.status, 200);
  assert.match(doc.headers["content-security-policy"], /^sandbox allow-scripts/);
  assert.match(doc.body.toString(), /Аналіз/);
  const img = await get(s, src.replace("index.html", "img/chart.png"));
  assert.equal(img.status, 200);
  assert.equal(img.headers["content-type"], "image/png");
  assert.deepEqual(img.body, PNG);

  // The copy is reachable only by its key, and only inside its folder.
  assert.equal((await get(s, src.replace(/\/blocks\/[0-9a-f]+\//, "/blocks/00000000000000000000000000000000/"))).status, 404);
  assert.equal((await get(s, src.replace("index.html", "../../project.json"))).status, 404);
  assert.equal((await get(s, src.replace("index.html", ".import.json"))).status, 404);
  // A sandboxed document (or another site) cannot use the API, even with the cookie.
  assert.equal((await get(s, "/api/projects", { authorization: `Bearer ${s.token}`, "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await get(s, "/api/projects", { authorization: `Bearer ${s.token}`, origin: "null" })).status, 403);

  // A retry of the same operation: the same block, placed once.
  const again = JSON.parse((await cli("import", root, "alpha", join(base, "gone"), "--op", "op-1")).out || "{}");
  assert.equal(again.ok, undefined, "the material is gone: the CLI says so before sending");
});

test("an agent command on a closed canvas, and the retry of an import is applied once", async t => {
  const { root, mat, s } = await setup(t);
  const pin = JSON.stringify({ kind: "pin.add", id: "agent-pin-1", project: "alpha", canvas: "side", pin: { id: "k1", x: 5, y: 5, note: "від агента" } });
  const c = await cli("cmd", root, pin);
  assert.equal(c.code, 0, c.err);
  assert.equal(JSON.parse(c.out).ok, true);
  assert.equal((await cli("cmd", root, pin)).code, 0, "a retry is the same answer");
  assert.equal(s.store.getSnapshot("alpha", "side").pins.length, 1);

  const a = JSON.parse((await cli("import", root, "alpha", mat, "--op", "op-2", "--canvas", "side")).out);
  const b = JSON.parse((await cli("import", root, "alpha", mat, "--op", "op-2", "--canvas", "side")).out);
  assert.equal(a.block, b.block);
  assert.equal(b.place.ok, true, "the place of the retry gets the same answer");
  assert.deepEqual(Object.keys(s.store.getSnapshot("alpha", "side").placements).sort(), ["E1", "T1"]);
  assert.equal(s.store.getSnapshot("alpha", "side").rev, 2);
});

test("refusals: a symbolic link in the material, an entry outside it, no server", async t => {
  const { root, mat, base } = await setup(t);
  writeFileSync(join(base, "secret.txt"), "outside");
  symlinkSync(join(base, "secret.txt"), join(mat, "leak.txt"));
  const r = await cli("import", root, "alpha", mat);
  assert.equal(r.code, 1);
  assert.match(r.err, /symbolic link/);
  rmSync(join(mat, "leak.txt"));
  const e = await cli("import", root, "alpha", mat, "--entry", "../secret.txt");
  assert.equal(e.code, 1);
  assert.match(e.err, /outside/);
  const none = await cli("import", join(base, "nowhere"), "alpha", mat);
  assert.match(none.err, /no server is running/);
  assert.ok(!existsSync(join(root, "alpha", "blocks")));
});

test("open hands the token to the browser in the fragment and prints no secret", async t => {
  const { root, s, base } = await setup(t);
  // Keep the detached opener cheap even when many Node workers start at once.
  const opener = join(base, "opener.sh");
  writeFileSync(opener, '#!/bin/sh\nprintf %s "$1" > "$0.tmp" && mv "$0.tmp" "$0.seen"\n', { mode: 0o755 });
  const seen = opener + ".seen";
  const r = await run(process.execPath, [CLI, "open", root, "alpha", "main"], { env: { ...process.env, CANVAS_OPEN: opener } });
  assert.equal(r.stdout.trim(), `opened http://127.0.0.1:${s.port}/?project=alpha&canvas=main`);
  assert.ok(!r.stdout.includes(s.token) && !r.stderr.includes(s.token));
  for (let i = 0; i < 200 && !existsSync(seen); i++) await new Promise(ok => setTimeout(ok, 50));
  assert.equal(readFileSync(seen, "utf8"), `http://127.0.0.1:${s.port}/?project=alpha&canvas=main#token=${s.token}`);
});

test("an imported page with broken or odd image references never breaks the project page, and nothing outside its copy is read", async t => {
  const { root, mat, s } = await setup(t);
  writeFileSync(join(mat, "index.html"), '<h1>x</h1><img src="missing.png"><img src="img/chart.png?v=1"><img src="//host.example/x.png"><img src="/etc/hosts"><img src="../../../../etc/hosts">');
  const r = JSON.parse((await cli("import", root, "alpha", mat, "--op", "op-img", "--canvas", "main")).out);
  assert.equal(r.ok, true);
  const page = await get(s, "/api/page?project=alpha", { authorization: `Bearer ${s.token}` });
  assert.equal(page.status, 200, page.body.toString());
  const body = page.body.toString();
  const e1 = JSON.parse(body).data.blocks.find(b => b.id === r.block);
  assert.match(e1.html, /^<iframe /);
  assert.ok(!body.includes("data:image"), "no image was read and embedded");
});

test("importing one HTML file takes it and the local files it names, not the rest of its folder", async t => {
  const { root, mat, base, s } = await setup(t);
  writeFileSync(join(mat, "index.html"), '<img src="img/chart.png?v=2"><img srcset="img/chart.png 1x, img/big.png 2x"><a href="#top">x</a><a href="https://example.com/">y</a><img src="gone.png"><link href="../outside.css">');
  writeFileSync(join(mat, "private.txt"), "not for the project");
  writeFileSync(join(base, "outside.css"), "body{}");
  symlinkSync(join(base, "outside.css"), join(mat, "unrelated-link.css"));
  const r = await cli("import", root, "alpha", join(mat, "index.html"), "--op", "op-file");
  assert.equal(r.code, 0, r.err);
  const out = JSON.parse(r.out);
  assert.equal(out.files, 2);
  assert.deepEqual([...out.missing].sort(), ["gone.png", "img/big.png"], "named but absent files are reported");
  const copied = (await import("node:fs")).readdirSync(join(root, "alpha", "blocks", out.block), { recursive: true }).filter(x => !x.startsWith(".")).sort();
  assert.deepEqual(copied, ["img", "img/chart.png", "index.html"]);
  assert.ok(!existsSync(join(root, "alpha", "blocks", out.block, "private.txt")));
  assert.ok(s.store.getState().projects.length === 1);
});

test("an import whose place failed (a wrong --canvas) is placed by the retry with the same --op and the right --canvas", async t => {
  const { root, mat, s } = await setup(t);
  // The import lands, the place does not: no such canvas.
  const bad = await cli("import", root, "alpha", mat, "--op", "op-fix", "--canvas", "nope");
  assert.equal(bad.code, 1);
  const first = JSON.parse(bad.out);
  assert.deepEqual([first.ok, first.place.ok, first.place.reason], [true, false, "unknown-canvas"]);
  // The retry: the same --op (no second block), the right canvas: placed now.
  const fixed = await cli("import", root, "alpha", mat, "--op", "op-fix", "--canvas", "side");
  assert.equal(fixed.code, 0, fixed.out + fixed.err);
  const second = JSON.parse(fixed.out);
  assert.equal(second.block, first.block, "the same block, not a second one");
  assert.equal(second.place.ok, true, JSON.stringify(second.place));
  assert.ok(Object.keys(s.store.getSnapshot("alpha", "side").placements).includes(first.block));
  const blocks = JSON.parse(readFileSync(join(root, "alpha", "project.json"), "utf8")).blocks.filter(b => b.kind === "explain");
  assert.equal(blocks.length, 1);
  // Once more with the same --canvas after a successful place: the same answer, nothing applied again.
  const rev = s.store.getSnapshot("alpha", "side").rev;
  const again = await cli("import", root, "alpha", mat, "--op", "op-fix", "--canvas", "side");
  assert.equal(again.code, 0);
  assert.deepEqual(JSON.parse(again.out).place, second.place);
  assert.equal(s.store.getSnapshot("alpha", "side").rev, rev);
});

test("a long --op still places: the place id stays within the command id limit, and a retry is the same answer", async t => {
  const { root, mat, s } = await setup(t);
  const op = `op-${"x".repeat(110)}`;                              // 113 characters: "<op>.place.side" would be 124
  const a = JSON.parse((await cli("import", root, "alpha", mat, "--op", op, "--canvas", "side")).out);
  assert.equal(a.place.ok, true, JSON.stringify(a.place));
  assert.ok(a.place.id.length <= 120);
  const b = JSON.parse((await cli("import", root, "alpha", mat, "--op", op, "--canvas", "side")).out);
  assert.deepEqual(b.place, a.place);
  assert.equal(s.store.getSnapshot("alpha", "side").rev, 1);
});

test("the same --op with another place (other --x/--y) is refused openly; a place written by the old CLI is not doubled", async t => {
  const { root, mat, s } = await setup(t);
  const a = JSON.parse((await cli("import", root, "alpha", mat, "--op", "op-pos", "--canvas", "side", "--x", "10", "--y", "20")).out);
  assert.equal(a.place.ok, true);
  const moved = await cli("import", root, "alpha", mat, "--op", "op-pos", "--canvas", "side", "--x", "99", "--y", "99");
  assert.equal(moved.code, 1);
  assert.equal(JSON.parse(moved.out).place.reason, "id-reused", "never applied silently");
  assert.deepEqual(s.store.getSnapshot("alpha", "side").placements[a.block].manual, { x: 10, y: 20 });

  // Before this change the place id was "<op>.place". A block placed that way, retried now with the same --op and
  // --canvas, is placed already: no second placement, no failure.
  const old = JSON.parse((await cli("import", root, "alpha", mat, "--op", "op-old")).out);
  const placed = await cli("cmd", root, JSON.stringify({ kind: "place", id: "op-old.place", project: "alpha", canvas: "main", block: old.block }));
  assert.equal(JSON.parse(placed.out).ok, true);
  const rev = s.store.getSnapshot("alpha", "main").rev;
  const retry = await cli("import", root, "alpha", mat, "--op", "op-old", "--canvas", "main");
  assert.equal(retry.code, 0, retry.out);
  assert.equal(JSON.parse(retry.out).place.reason, "already-placed");
  assert.equal(s.store.getSnapshot("alpha", "main").rev, rev);
  assert.equal(Object.keys(s.store.getSnapshot("alpha", "main").placements).filter(b => b === old.block).length, 1);
});
