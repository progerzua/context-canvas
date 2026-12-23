// The page's server port (core/persist client) against the real local server, with a node:http transport.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../persist/server.mjs";
import { nodeFs } from "../persist/node.mjs";
import { createServerClient } from "../persist/dist/client.js";

const PROJECT = {
  format: "canvas-project/1", id: "alpha", title: "Alpha",
  blocks: [{ id: "T1", kind: "text", content: "a" }, { id: "T2", kind: "text", content: "b" }],
  canvases: [{ id: "main", title: "Main", placements: [{ block: "T1", x: 0, y: 0 }, "T2"] }],
};
function folder(t) {
  const root = mkdtempSync(join(tmpdir(), "canvas-client-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "alpha"));
  writeFileSync(join(root, "alpha", "project.json"), JSON.stringify(PROJECT));
  return root;
}

/** node:http transport to a server handle { port, token } that may be swapped (restart). hooks: { beforeAnswer } */
function transport(target, hooks = {}) {
  return {
    async post(path, body) {
      if (hooks.beforeSend) await hooks.beforeSend(path, body);
      return new Promise((ok, fail) => {
        const data = JSON.stringify(body);
        const req = http.request({ host: "127.0.0.1", port: target.s.port, method: "POST", path, headers: {
          host: `127.0.0.1:${target.s.port}`, authorization: `Bearer ${target.s.token}`, "content-type": "application/json" } }, res => {
          let text = "";
          res.on("data", c => { text += c; });
          res.on("end", async () => {
            const answer = { status: res.statusCode, body: text ? JSON.parse(text) : null };
            try { if (hooks.beforeAnswer) await hooks.beforeAnswer(path, body, answer); } catch (e) { return fail(e); }
            ok(answer);
          });
        });
        req.on("error", fail);
        req.end(data);
      });
    },
    events(query, on) {
      let closed = false;
      const req = http.get({ host: "127.0.0.1", port: target.s.port, path: `/api/events?token=${target.s.token}&${query}`, headers: { host: `127.0.0.1:${target.s.port}` } }, res => {
        if (res.statusCode !== 200) { res.resume(); if (!closed) on.error(); return; }
        on.open();
        let buf = "";
        res.on("data", c => {
          buf += c;
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
            const ev = /^event: (.*)$/m.exec(chunk)?.[1], data = /^data: (.*)$/m.exec(chunk)?.[1];
            if (ev) on.message(ev, JSON.parse(data));
          }
        });
        res.on("close", () => { if (!closed) on.error(); });
      });
      req.on("error", () => { if (!closed) on.error(); });
      return () => { closed = true; req.destroy(); };
    },
  };
}
const timers = { after(ms, fn) { const t = setTimeout(fn, ms); return () => clearTimeout(t); } };
const client = (target, session, hooks) => createServerClient({ transport: transport(target, hooks), timers, session, backoff: () => 30 });
const until = async (pred, ms = 3000) => {
  const end = Date.now() + ms;
  while (!pred()) { if (Date.now() > end) throw new Error("timed out"); await new Promise(r => setTimeout(r, 10)); }
};
const move = (id, to, expect) => ({ kind: "move", id, project: "alpha", canvas: "main", block: "T1", expect, to });

test("two pages of one canvas: both get every confirmed snapshot, the result only the sender", async t => {
  const target = { s: await startServer(folder(t)) };
  t.after(() => target.s.close());
  const a = client(target, "page-a"), b = client(target, "page-b");
  t.after(() => { a.dispose(); b.dispose(); });
  const pa = a.forCanvas("alpha", "main"), pb = b.forCanvas("alpha", "main");
  const seenA = [], seenB = [];
  pa.subscribe(s => seenA.push(s.rev));
  pb.subscribe(s => seenB.push(s.rev));
  assert.equal((await pa.ready).rev, 0);
  assert.equal((await pb.ready).rev, 0);
  const out = await pa.send(move("m1", { x: 5, y: 5 }, { x: 0, y: 0 }));
  assert.equal(out.result.ok, true);
  await until(() => seenB.includes(1));
  assert.deepEqual(pb.getSnapshot().placements.T1, { manual: { x: 5, y: 5 } });
  await until(() => a.status().pending === 0);
  await new Promise(r => setTimeout(r, 100));               // the stream's copy of rev 1 has arrived by now
  assert.deepEqual(seenA, [0, 1], "no duplicate of the same rev");
  assert.equal(a.status().pending, 0);
  assert.equal(a.status().connected, true);
});

test("a lost answer is retried with the same id and applied once; the change counts as unsaved meanwhile", async t => {
  const target = { s: await startServer(folder(t)) };
  t.after(() => target.s.close());
  let drop = 1, pendingSeen = 0;
  const c = client(target, "page", {
    async beforeAnswer(path) { if (path === "/api/cmd" && drop > 0) { drop--; pendingSeen = c.status().pending; throw new Error("connection reset"); } },
  });
  t.after(() => c.dispose());
  const p = c.forCanvas("alpha", "main");
  await p.ready;
  const out = await p.send({ kind: "pin.add", id: "k-1", project: "alpha", canvas: "main", pin: { id: "k1", x: 0, y: 0, note: "" } });
  assert.equal(out.result.ok, true);
  assert.equal(pendingSeen, 1);
  assert.equal(target.s.store.getSnapshot("alpha", "main").pins.length, 1);
  assert.equal(target.s.store.getSnapshot("alpha", "main").rev, 1);
  assert.equal(c.status().pending, 0);
  assert.equal(c.status().lastError, null);
});

test("hold: the agent waits during the drag, and the release comes only after the drop is answered", async t => {
  const target = { s: await startServer(folder(t)) };
  t.after(() => target.s.close());
  let slowCmd = null;
  const c = client(target, "page", {
    async beforeSend(path) { if (path === "/api/cmd" && slowCmd) await slowCmd; },
  });
  t.after(() => c.dispose());
  const p = c.forCanvas("alpha", "main");
  await p.ready;
  const release = p.hold("T1");
  await until(() => target.s.hub.status("alpha", "main").leases === 1);
  const agent = target.s.hub.submit(move("agent-1", { x: 900, y: 900 }, { x: 0, y: 0 }), { role: "agent", session: "cli" });
  // The drop: its request is held up on the way to the server, and the gesture ends right away.
  let letGo;
  slowCmd = new Promise(r => { letGo = r; });
  const drop = p.send(move("drop-1", { x: 40, y: 40 }, { x: 0, y: 0 }));
  release();
  await new Promise(r => setTimeout(r, 100));
  letGo();
  assert.equal((await drop).result.ok, true);
  const a = await agent;
  assert.equal(a.result.reason, "stale", "the agent's change did not overwrite the reader's drop");
  assert.deepEqual(target.s.store.getSnapshot("alpha", "main").placements.T1, { manual: { x: 40, y: 40 } });
  await until(() => target.s.hub.status("alpha", "main").leases === 0);
});

test("a cancelled drag releases at once; a refused drop releases too", async t => {
  const target = { s: await startServer(folder(t)) };
  t.after(() => target.s.close());
  const c = client(target, "page");
  t.after(() => c.dispose());
  const p = c.forCanvas("alpha", "main");
  await p.ready;
  const r1 = p.hold("T1");
  await until(() => target.s.hub.status("alpha", "main").leases === 1);
  r1();
  await until(() => target.s.hub.status("alpha", "main").leases === 0);
  const r2 = p.hold("T1");
  await until(() => target.s.hub.status("alpha", "main").leases === 1);
  const stale = await p.send(move("bad-1", { x: 1, y: 1 }, { x: 77, y: 77 }));
  assert.equal(stale.result.reason, "stale");
  r2();
  await until(() => target.s.hub.status("alpha", "main").leases === 0);
});

test("after a server restart the page reconnects and reads the confirmed state, including changes made meanwhile", async t => {
  const root = folder(t);
  const target = { s: await startServer(root) };
  const port = target.s.port;
  const c = client(target, "page");
  t.after(() => c.dispose());
  const p = c.forCanvas("alpha", "main");
  await p.ready;
  await p.send(move("m1", { x: 1, y: 2 }, { x: 0, y: 0 }));
  await target.s.close();
  await until(() => !c.status().connected);
  // The agent changes the canvas while the page is away (the server is back on the same address).
  target.s = await startServer(root, { port });
  t.after(() => target.s.close());
  await target.s.hub.submit({ kind: "pin.add", id: "a1", project: "alpha", canvas: "main", pin: { id: "k", x: 0, y: 0, note: "агент" } }, { role: "agent", session: "cli" });
  await until(() => p.getSnapshot().rev === 2);
  assert.deepEqual(p.getSnapshot().pins.map(x => x.note), ["агент"]);
  assert.deepEqual(p.getSnapshot().placements.T1, { manual: { x: 1, y: 2 } });
  assert.equal(c.status().connected, true);
});

test("a failed write is visible: the refusal comes back and status carries the reason", async t => {
  let fail = false;
  const fs = { ...nodeFs, rename(a, b) { if (fail) throw new Error("disk full"); nodeFs.rename(a, b); } };
  const target = { s: await startServer(folder(t), { fs }) };
  t.after(() => target.s.close());
  const c = client(target, "page");
  t.after(() => c.dispose());
  const p = c.forCanvas("alpha", "main");
  await p.ready;
  fail = true;
  const out = await p.send(move("m1", { x: 3, y: 3 }, { x: 0, y: 0 }));
  assert.equal(out.result.reason, "storage");
  assert.match(c.status().lastError, /disk full/);
  fail = false;
  assert.equal((await p.send(move("m1", { x: 3, y: 3 }, { x: 0, y: 0 }))).result.ok, true);
  assert.equal(c.status().lastError, null);
});

test("disposing a port settles its waiting send, but the command already handed over still lands", async t => {
  const target = { s: await startServer(folder(t)) };
  t.after(() => target.s.close());
  let hold = null;
  const c = createServerClient({ transport: transport(target, { async beforeAnswer() { if (hold) await hold; } }), timers, session: "page",
    disposedError: id => Object.assign(new Error("disposed"), { name: "PortDisposedError", commandId: id }) });
  t.after(() => c.dispose());
  const p = c.forCanvas("alpha", "main");
  await p.ready;
  let go;
  hold = new Promise(r => { go = r; });
  const sent = p.send(move("m1", { x: 9, y: 9 }, { x: 0, y: 0 }));
  p.dispose();
  await assert.rejects(sent, e => e.name === "PortDisposedError" && e.commandId === "m1");
  go();
  await until(() => target.s.store.getSnapshot("alpha", "main").rev === 1);
});

test("a canvas put back to an older rev while the server was down: the page is told to reset and then follows again", async t => {
  const root = folder(t);
  const target = { s: await startServer(root) };
  const port = target.s.port;
  const c = client(target, "page");
  t.after(() => c.dispose());
  const resets = [];
  c.onReset((p, cv) => resets.push(`${p}~${cv}`));
  const p = c.forCanvas("alpha", "main");
  await p.ready;
  for (let i = 1; i <= 3; i++) await p.send({ kind: "pin.add", id: `k-${i}`, project: "alpha", canvas: "main", pin: { id: `k${i}`, x: 0, y: 0, note: "" } });
  assert.equal(p.getSnapshot().rev, 3);
  await target.s.close();
  await until(() => !c.status().connected);
  // The file is restored to an older version (git checkout) before the server comes back.
  const f = join(root, "alpha", "canvases", "main.json");
  const old = JSON.parse(readFileSync(f, "utf8"));
  writeFileSync(f, JSON.stringify({ ...old, rev: 1, pins: old.pins.slice(0, 1), done: old.done.slice(0, 1) }, null, 2));
  target.s = await startServer(root, { port });
  t.after(() => target.s.close());
  await until(() => resets.length === 1);
  assert.deepEqual(resets, ["alpha~main"]);
  assert.equal(p.getSnapshot().rev, 1);
  assert.equal(p.getSnapshot().pins.length, 1);
  const seen = [];
  p.subscribe(s => seen.push(s.rev));
  await target.s.hub.submit({ kind: "pin.add", id: "a-1", project: "alpha", canvas: "main", pin: { id: "z", x: 0, y: 0, note: "" } }, { role: "agent", session: "cli" });
  await until(() => seen.includes(2));
});

test("a drag that ends before its lease comes back gives the lease up at once (not after the TTL)", async t => {
  const target = { s: await startServer(folder(t)) };
  t.after(() => target.s.close());
  let holdAnswer = null;
  const c = client(target, "page", { async beforeAnswer(path) { if (path === "/api/hold" && holdAnswer) await holdAnswer; } });
  t.after(() => c.dispose());
  const p = c.forCanvas("alpha", "main");
  await p.ready;
  let go;
  holdAnswer = new Promise(r => { go = r; });
  const release = p.hold("T1");
  await until(() => target.s.hub.status("alpha", "main").leases === 1);   // granted on the server, answer delayed
  release();                                                             // a quick click: the gesture is over
  go();
  await until(() => target.s.hub.status("alpha", "main").leases === 0, 2000);
  // And an agent waiting for this canvas goes on right away.
  const agent = await target.s.hub.submit({ kind: "pin.add", id: "a1", project: "alpha", canvas: "main", pin: { id: "k", x: 0, y: 0, note: "" } }, { role: "agent", session: "cli" });
  assert.equal(agent.result.ok, true);
});
