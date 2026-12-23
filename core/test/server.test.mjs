// The local server (core/persist/server.mjs) over a temp folder of projects: real HTTP and SSE on 127.0.0.1.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer, LOCK_FILE } from "../persist/server.mjs";
import { nodeFs } from "../persist/node.mjs";

const PROJECT = {
  format: "canvas-project/1", id: "alpha", title: "Alpha",
  blocks: [{ id: "T1", kind: "text", content: "a" }, { id: "T2", kind: "text", content: "b" }],
  canvases: [{ id: "main", title: "Main", placements: [{ block: "T1", x: 0, y: 0 }, "T2"] }, { id: "side", title: "Side", placements: ["T1"] }],
};

function folder(t) {
  const root = mkdtempSync(join(tmpdir(), "canvas-server-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "alpha"));
  writeFileSync(join(root, "alpha", "project.json"), JSON.stringify(PROJECT));
  return root;
}
async function serve(t, root, opts) {
  const s = await startServer(root, opts);
  t.after(() => s.close());
  return s;
}

/** One HTTP request with full control of the headers. */
function request(s, method, path, body, headers = {}) {
  return new Promise((ok, fail) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port: s.port, method, path, headers: {
      host: `127.0.0.1:${s.port}`, authorization: `Bearer ${s.token}`, ...(data ? { "content-type": "application/json" } : {}), ...headers } }, res => {
      let text = "";
      res.on("data", c => { text += c; });
      res.on("end", () => ok({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
    });
    req.on("error", fail);
    if (data) req.write(data);
    req.end();
  });
}
/** A GET whose body stays text (the HTML shells are not JSON). */
function text(s, path, headers = {}) {
  return new Promise((ok, fail) => {
    const req = http.request({ host: "127.0.0.1", port: s.port, method: "GET", path, headers: { host: `127.0.0.1:${s.port}`, ...headers } }, res => {
      let body = "";
      res.on("data", c => { body += c; });
      res.on("end", () => ok({ status: res.statusCode, type: res.headers["content-type"], body }));
    });
    req.on("error", fail);
    req.end();
  });
}
const cmd = (s, c, role = "gui", session = "page-1") => request(s, "POST", "/api/cmd", { cmd: c, role, session });
const on = (kind, id, canvas, extra = {}) => ({ kind, id, project: "alpha", canvas, ...extra });

/** A subscriber: the events it got, waitFor(predicate), close(). */
function subscribe(s, session, canvases) {
  const got = [];
  const waiters = [];
  const qs = new URLSearchParams([["token", s.token], ["session", session], ...canvases.map(c => ["canvas", c])]);
  const req = http.get({ host: "127.0.0.1", port: s.port, path: `/api/events?${qs}`, headers: { host: `127.0.0.1:${s.port}` } }, res => {
    let buf = "";
    res.on("data", c => {
      buf += c;
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /^event: (.*)$/m.exec(chunk)?.[1], data = /^data: (.*)$/m.exec(chunk)?.[1];
        if (ev) got.push({ event: ev, data: JSON.parse(data) });
        for (const w of [...waiters]) if (w.pred()) { waiters.splice(waiters.indexOf(w), 1); w.ok(); }
      }
    });
  });
  req.on("error", () => {});
  return {
    got,
    waitFor(pred, ms = 3000) {
      if (pred()) return Promise.resolve();
      return new Promise((ok, fail) => {
        const w = { pred, ok };
        waiters.push(w);
        setTimeout(() => fail(new Error(`no such event; got ${JSON.stringify(got)}`)), ms).unref();
      });
    },
    close() { req.destroy(); },
  };
}
const snaps = (sub, canvas) => sub.got.filter(e => e.event === "snapshot" && e.data.canvas === canvas).map(e => e.data.snapshot);

test("only this machine's pages with the token reach the data", async t => {
  const s = await serve(t, folder(t));
  assert.equal((await request(s, "GET", "/api/projects", undefined, { authorization: "" })).status, 401);
  assert.equal((await request(s, "GET", "/api/projects", undefined, { host: `evil.example:${s.port}` })).status, 403, "DNS rebinding");
  assert.equal((await request(s, "GET", "/api/projects", undefined, { origin: "http://evil.example" })).status, 403);
  assert.equal((await request(s, "POST", "/api/cmd", undefined, { "content-type": "text/plain" })).status, 415);
  const ok = await request(s, "GET", "/api/projects", undefined, { origin: `http://localhost:${s.port}` });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.projects, [{ id: "alpha", title: "Alpha", canvases: [{ id: "main", title: "Main" }, { id: "side", title: "Side" }] }]);
  const lock = join(s.store.root, LOCK_FILE);
  assert.equal(statSync(lock).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(lock, "utf8")).token, s.token);
});

test("two subscribers of one canvas both get the confirmed snapshot; the result goes to the initiator only", async t => {
  const s = await serve(t, folder(t));
  const a = subscribe(s, "page-a", ["alpha~main"]), b = subscribe(s, "page-b", ["alpha~main"]), c = subscribe(s, "page-c", ["alpha~side"]);
  t.after(() => { a.close(); b.close(); c.close(); });
  await a.waitFor(() => snaps(a, "alpha~main").length === 1);      // the current state on connect
  await b.waitFor(() => snaps(b, "alpha~main").length === 1);
  const r = await cmd(s, on("move", "m1", "main", { block: "T1", expect: { x: 0, y: 0 }, to: { x: 7, y: 8 } }), "gui", "page-a");
  assert.equal(r.body.result.ok, true);
  await a.waitFor(() => snaps(a, "alpha~main").some(x => x.rev === 1));
  await b.waitFor(() => snaps(b, "alpha~main").some(x => x.rev === 1));
  assert.deepEqual(snaps(b, "alpha~main").at(-1).placements.T1, { manual: { x: 7, y: 8 } });
  assert.ok(!a.got.some(e => "result" in e.data), "subscribers get snapshots, never results");
  assert.equal(snaps(c, "alpha~main").length, 0, "another canvas hears nothing");
});

test("a lost answer is retried once; a stale command is refused with the current value", async t => {
  const s = await serve(t, folder(t));
  const move = on("move", "m1", "main", { block: "T1", expect: { x: 0, y: 0 }, to: { x: 1, y: 1 } });
  const first = await cmd(s, move);
  const again = await cmd(s, move);                                // the page never saw the first answer
  assert.deepEqual(again.body.result, first.body.result);
  assert.equal(again.body.snapshot.rev, 1);
  const stale = await cmd(s, on("move", "m2", "main", { block: "T1", expect: { x: 0, y: 0 }, to: { x: 5, y: 5 } }), "agent", "cli");
  assert.equal(stale.body.result.reason, "stale");
  assert.deepEqual(stale.body.result.current, { manual: { x: 1, y: 1 } });
  assert.equal((await cmd(s, { ...move, to: { x: 2, y: 2 } })).body.result.reason, "id-reused");
});

test("manual priority over HTTP: the agent waits during a drag; a disconnect of the page ends the drag", async t => {
  const s = await serve(t, folder(t));
  const page = subscribe(s, "page-1", ["alpha~main"]);
  await page.waitFor(() => snaps(page, "alpha~main").length === 1);
  const h = await request(s, "POST", "/api/hold", { project: "alpha", canvas: "main", block: "T1", session: "page-1" });
  assert.equal(h.body.ok, true);
  await page.waitFor(() => page.got.some(e => e.event === "hold" && e.data.held));
  let answered = false;
  const agent = cmd(s, on("pin.add", "a1", "main", { pin: { id: "k1", x: 0, y: 0, note: "агент" } }), "agent", "cli").then(r => { answered = true; return r; });
  await new Promise(r => setTimeout(r, 150));
  assert.equal(answered, false, "the agent waits while the reader drags");
  page.close();                                                    // the tab is closed mid-drag
  assert.equal((await agent).body.result.ok, true);
  assert.equal(s.store.getSnapshot("alpha", "main").pins.length, 1);
});

test("a failed write is a visible refusal; after a restart the data, positions and pins are the same", async t => {
  const root = folder(t);
  let fail = false;
  const fs = { ...nodeFs, rename(a, b) { if (fail) throw new Error("disk full"); nodeFs.rename(a, b); } };
  const s1 = await startServer(root, { fs });
  await cmd(s1, on("move", "m1", "main", { block: "T1", expect: { x: 0, y: 0 }, to: { x: 30, y: 40 } }));
  await cmd(s1, on("pin.add", "p1", "main", { pin: { id: "k1", x: 3, y: 4, note: "тут" } }));
  await cmd(s1, { kind: "project.create", id: "c1", title: "Beta", set: "new" }, "agent", "cli");
  fail = true;
  const bad = await cmd(s1, on("pin.add", "p2", "main", { pin: { id: "k2", x: 0, y: 0, note: "" } }));
  assert.equal(bad.body.result.reason, "storage");
  assert.match(bad.body.result.message, /disk full/);
  // A second server cannot take the same folder.
  await assert.rejects(startServer(root), /already serves/);
  const before = (await request(s1, "GET", "/api/canvas?project=alpha&canvas=main")).body.snapshot;
  const list = (await request(s1, "GET", "/api/projects")).body;
  await s1.close();
  assert.ok(!existsSync(join(root, LOCK_FILE)));

  const s2 = await serve(t, root);
  assert.deepEqual((await request(s2, "GET", "/api/canvas?project=alpha&canvas=main")).body.snapshot, before);
  assert.deepEqual((await request(s2, "GET", "/api/projects")).body, list);
  assert.equal(before.rev, 2);
  assert.deepEqual(before.pins.map(p => p.note), ["тут"]);
  assert.equal((await cmd(s2, on("pin.add", "p2", "main", { pin: { id: "k2", x: 0, y: 0, note: "" } }))).body.result.ok, true, "the refused id can be sent again");
});

test("a lock left by a dead server does not block a new one", async t => {
  const root = folder(t);
  writeFileSync(join(root, LOCK_FILE), JSON.stringify({ pid: 2 ** 22 + 12345, port: 1, token: "x" }));
  const s = await serve(t, root);
  assert.equal((await request(s, "GET", "/api/projects")).status, 200);
});

test("a damaged lock left behind (empty, cut short) does not block the server for ever", async t => {
  for (const text of ["", "{\"pid\": 12"]) {
    const root = folder(t);
    writeFileSync(join(root, LOCK_FILE), text);
    const old = (Date.now() - 60_000) / 1000;
    utimesSync(join(root, LOCK_FILE), old, old);
    const s = await serve(t, root);
    assert.equal((await request(s, "GET", "/api/projects")).status, 200, JSON.stringify(text));
  }
});

test("two servers (two folders) keep separate logins: one cookie never overwrites or opens the other", async t => {
  const a = await serve(t, folder(t)), b = await serve(t, folder(t));
  const login = async s => (await request(s, "POST", "/api/login", {}, { "content-type": "application/json" })).status;
  const cookieFrom = async s => new Promise((ok, fail) => {
    const req = http.request({ host: "127.0.0.1", port: s.port, method: "POST", path: "/api/login", headers: { host: `127.0.0.1:${s.port}`, authorization: `Bearer ${s.token}`, "content-type": "application/json" } },
      res => { res.resume(); ok(res.headers["set-cookie"][0].split(";")[0]); });
    req.on("error", fail); req.end("{}");
  });
  assert.equal(await login(a), 200);
  const ca = await cookieFrom(a), cb = await cookieFrom(b);
  assert.notEqual(ca.split("=")[0], cb.split("=")[0], "different names");
  // The browser sends every 127.0.0.1 cookie to both: each server takes only its own.
  const jar = `${ca}; ${cb}`;
  assert.equal((await request(a, "GET", "/api/projects", undefined, { authorization: "", cookie: jar })).status, 200);
  assert.equal((await request(b, "GET", "/api/projects", undefined, { authorization: "", cookie: jar })).status, 200);
  assert.equal((await request(b, "GET", "/api/projects", undefined, { authorization: "", cookie: `${ca.split("=")[0]}=${b.token}` })).status, 401, "the other folder's name does not count");
  assert.equal((await request(a, "GET", "/api/projects", undefined, { authorization: "", cookie: cb })).status, 401);
});

test("the folder gets a .gitignore for the token and the lock, unless it has one", async t => {
  const a = folder(t);
  await (await startServer(a)).close();
  assert.equal(readFileSync(join(a, ".gitignore"), "utf8"), ".server-token\n.server.json\n");
  const b = folder(t);
  writeFileSync(join(b, ".gitignore"), "mine\n");
  await (await startServer(b)).close();
  assert.equal(readFileSync(join(b, ".gitignore"), "utf8"), "mine\n");
});

test("a page that reopens its event stream keeps its drag; a page that is gone loses it after the grace", async t => {
  const s = await serve(t, folder(t), { sessionGraceMs: 300 });
  const first = subscribe(s, "page-1", ["alpha~main"]);
  await first.waitFor(() => snaps(first, "alpha~main").length === 1);
  assert.equal((await request(s, "POST", "/api/hold", { project: "alpha", canvas: "main", block: "T1", session: "page-1" })).body.ok, true);
  // The page now also shows "side": the client closes its stream and opens a new one.
  first.close();
  await new Promise(r => setTimeout(r, 100));                // the new connection comes a little later
  const second = subscribe(s, "page-1", ["alpha~main", "alpha~side"]);
  await second.waitFor(() => snaps(second, "alpha~side").length === 1);
  await new Promise(r => setTimeout(r, 500));
  assert.equal(s.hub.status("alpha", "main").leases, 1, "the drag goes on");
  second.close();
  await new Promise(r => setTimeout(r, 600));
  assert.equal(s.hub.status("alpha", "main").leases, 0, "gone for good: the drag is over");
});

function assertShells(root, workspace) {
  assert.equal(root.status, 200);
  assert.equal(workspace.status, 200);
  assert.match(root.type, /text\/html/);
  assert.match(workspace.type, /text\/html/);
  assert.match(root.body, /id="gui-pane"/);
  assert.doesNotMatch(root.body, /id="workspace-root"/);
  assert.match(workspace.body, /id="workspace-root"/);
  assert.doesNotMatch(workspace.body, /id="gui-pane"/);
  assert.match(root.body, /__canvasFrontend/);
  assert.match(workspace.body, /__canvasFrontend/);
  assert.doesNotMatch(root.body, /\/\*__FRONTEND__\*\//);
  assert.doesNotMatch(workspace.body, /\/\*__STYLES__\*\//);
}

test("GET / and GET /workspace keep their own shells, whichever is opened first", async t => {
  const rootFirst = await serve(t, folder(t));
  const root = await text(rootFirst, "/");
  const workspace = await text(rootFirst, "/workspace");
  const rootAgain = await text(rootFirst, "/");
  const workspaceAgain = await text(rootFirst, "/workspace");
  assertShells(root, workspace);
  assert.equal(rootAgain.body, root.body, "the root cache still serves the GUI");
  assert.equal(workspaceAgain.body, workspace.body, "the workspace cache still serves the workspace");

  const workspaceFirst = await serve(t, folder(t));
  const ws = await text(workspaceFirst, "/workspace");
  const gui = await text(workspaceFirst, "/");
  const wsAgain = await text(workspaceFirst, "/workspace");
  const guiAgain = await text(workspaceFirst, "/");
  assertShells(gui, ws);
  assert.equal(wsAgain.body, ws.body);
  assert.equal(guiAgain.body, gui.body);
  assert.equal(gui.body, root.body, "the GUI does not depend on which shell was rendered first");
  assert.equal(ws.body, workspace.body);
});

test("the app scripts are the exact list; /workspace still requires the loopback host", async t => {
  const s = await serve(t, folder(t));
  const workspaceJs = await text(s, "/app/workspace.js");
  const hostFile = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../persist/dist/workspace-host.js"), "utf8");
  assert.equal(workspaceJs.status, 200);
  assert.match(workspaceJs.type, /javascript/);
  assert.equal(workspaceJs.body, hostFile, "/app/workspace.js is dist/workspace-host.js");
  assert.match(workspaceJs.body, /createWorkspaceHost/);
  assert.equal((await text(s, "/app/client.js")).status, 200);
  assert.equal((await text(s, "/app/host.js")).status, 200);
  assert.equal((await text(s, "/app/workspace-host.js")).status, 404);
  assert.equal((await text(s, "/app/nope.js")).status, 404);
  assert.equal((await text(s, "/app/workspace.js.map")).status, 404);
  assert.equal((await text(s, "/workspace", { host: `evil.example:${s.port}` })).status, 403);
  assert.equal((await text(s, "/", { origin: "http://evil.example" })).status, 403);
  assert.equal((await request(s, "GET", "/api/projects", undefined, { authorization: "" })).status, 401);
});
