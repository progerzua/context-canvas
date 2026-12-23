// Several panes over one server project: a late page answer never mounts, a remount flushes the pane
// before it would drop the port and then keeps that port, and each pane has its own paneViewKey.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bindPaneDispose, createWorkspaceHost } from "../persist/dist/workspace-host.js";
import { paneViewKey } from "../frontend/dist/pure/keys.js";

function rig() {
  const requests = [];
  const ports = [];
  const said = [];
  let n = 0;
  const host = createWorkspaceHost({
    fetchPage(project) {
      const k = ++n;
      return new Promise((resolve, reject) => {
        requests.push({
          project,
          n: k,
          resolve: () => resolve({ data: { project, n: k, projectMeta: { id: project } } }),
          reject,
        });
      });
    },
    forCanvas(project, canvas) {
      const port = {
        project,
        canvas,
        disposed: false,
        dispose() { this.disposed = true; },
      };
      ports.push(port);
      return port;
    },
    viewKey: (project, canvas, paneId) => paneViewKey(`workspace:${project}`, `${project}~${canvas}`, paneId),
    say(text) { said.push(text); },
  });
  const answer = async k => {
    requests.find(r => r.n === k).resolve();
    await new Promise(r => setImmediate(r));
  };
  const fail = async k => {
    requests.find(r => r.n === k).reject(Object.assign(new Error("HTTP 500"), { details: ["boom"] }));
    await new Promise(r => setImmediate(r));
  };
  return { host, requests, ports, said, answer, fail };
}

function pane(port) {
  const events = [];
  const item = {
    events,
    view: { x: 1, y: 2, s: 1 },
    getView() { return this.view; },
    dispose() { events.push(port.disposed ? "flush-dead" : "flush"); },
  };
  return item;
}

async function openAlpha(r) {
  const ticket = r.host.startSwitch();
  const pending = r.host.finishSwitch(ticket, "alpha");
  await r.answer(1);
  assert.equal((await pending).ok, true);
}

test("A → B → A answered 3, 2, 1 keeps only the latest project, and a late error stays quiet", async () => {
  const r = rig();
  const t1 = r.host.startSwitch();
  const p1 = r.host.finishSwitch(t1, "alpha");
  const t2 = r.host.startSwitch();
  const p2 = r.host.finishSwitch(t2, "beta");
  const t3 = r.host.startSwitch();
  const p3 = r.host.finishSwitch(t3, "alpha");
  await r.answer(3);
  await r.answer(2);
  await r.fail(1);
  assert.deepEqual(await p3, { ok: true, data: { project: "alpha", n: 3, projectMeta: { id: "alpha" } } });
  assert.deepEqual(await p2, { ok: false });
  assert.deepEqual(await p1, { ok: false });
  assert.deepEqual(r.said, [], "a superseded failure does not cover the page");
  assert.equal(r.host.cached("alpha").n, 3);
  assert.equal(r.host.cached("beta"), null);
});

test("the latest switch's own error is shown, and it does not erase a newer success", async () => {
  const r = rig();
  const t1 = r.host.startSwitch();
  const p1 = r.host.finishSwitch(t1, "alpha");
  await r.fail(1);
  assert.equal((await p1).ok, false);
  assert.match(r.said.at(-1), /HTTP 500/);
  assert.match(r.said.at(-1), /boom/);
  const t2 = r.host.startSwitch();
  const p2 = r.host.finishSwitch(t2, "beta");
  const t3 = r.host.startSwitch();
  const p3 = r.host.finishSwitch(t3, "alpha");
  await r.answer(3);
  await r.fail(2);
  assert.equal((await p3).ok, true);
  assert.equal((await p2).ok, false);
  assert.equal(r.said.length, 1, "the stale beta error is not reported");
  assert.equal(r.host.cached("alpha").n, 3);
});

test("two panes of one collection get two ports and two paneViewKey cameras", async () => {
  const r = rig();
  await openAlpha(r);
  const a = r.host.adopt("pane-a", "alpha", "main");
  const b = r.host.adopt("pane-b", "alpha", "main");
  assert.ok(a && b);
  assert.notEqual(a.port, b.port);
  assert.equal(a.port.disposed, false);
  assert.equal(b.port.disposed, false);
  assert.equal(a.viewKey, paneViewKey("workspace:alpha", "alpha~main", "pane-a"));
  assert.equal(b.viewKey, paneViewKey("workspace:alpha", "alpha~main", "pane-b"));
  assert.notEqual(a.viewKey, b.viewKey);
  const again = r.host.adopt("pane-a", "alpha", "main");
  assert.equal(again.port, a.port, "the same pane and collection keep their port");
  assert.equal(r.ports.length, 2);
});

test("closing one pane flushes it before dropping its port and leaves the other pane's port", async () => {
  const r = rig();
  await openAlpha(r);
  const a = r.host.adopt("pane-a", "alpha", "main");
  const b = r.host.adopt("pane-b", "alpha", "main");
  const paneA = bindPaneDispose(pane(a.port), "pane-a", r.host);
  const paneB = bindPaneDispose(pane(b.port), "pane-b", r.host);
  r.host.track("pane-a", paneA);
  r.host.track("pane-b", paneB);
  paneA.dispose();
  assert.deepEqual(paneA.events, ["flush"]);
  assert.equal(a.port.disposed, true);
  assert.equal(b.port.disposed, false);
  assert.equal(r.host.portOf("pane-a"), null);
  assert.equal(r.host.portOf("pane-b"), b.port);
  paneA.dispose();
  assert.deepEqual(paneA.events, ["flush"], "a second dispose does not run again");
});

test("a remount flushes the draft through the live port and then reuses that port", async () => {
  const r = rig();
  await openAlpha(r);
  const bound = r.host.adopt("pane-a", "alpha", "main");
  const item = bindPaneDispose(pane(bound.port), "pane-a", r.host);
  r.host.track("pane-a", item);
  let rebuilt = false;
  const remounting = r.host.remountProject("alpha", () => {
    assert.equal(r.host.cached("alpha").n, 2);
    item.dispose();
    assert.deepEqual(item.events, ["flush"]);
    assert.equal(bound.port.disposed, false, "the port is still there for the flushed draft");
    const next = r.host.adopt("pane-a", "alpha", "main");
    assert.equal(next.port, bound.port);
    const fresh = bindPaneDispose(pane(next.port), "pane-a", r.host);
    r.host.track("pane-a", fresh);
    rebuilt = true;
  });
  await r.answer(2);
  assert.equal(await remounting, true);
  assert.equal(rebuilt, true);
  assert.equal(bound.port.disposed, false);
  assert.equal(r.host.portOf("pane-a"), bound.port);
});

test("a remount in flight loses to a project switch and does not rebuild", async () => {
  const r = rig();
  await openAlpha(r);
  r.host.adopt("pane-a", "alpha", "main");
  let rebuilt = false;
  const remount = r.host.remountProject("alpha", () => { rebuilt = true; });
  const t1 = r.host.startSwitch();
  const switched = r.host.finishSwitch(t1, "beta");
  await r.fail(2);
  await r.answer(3);
  assert.equal(await remount, false);
  assert.equal(rebuilt, false);
  assert.equal((await switched).ok, true);
  assert.equal(r.host.cached("beta").n, 3);
  assert.equal(r.said.length, 0);
});

test("an older catalog refetch does not overwrite the newer page", async () => {
  const r = rig();
  await openAlpha(r);
  const rebuilt = [];
  const first = r.host.remountProject("alpha", () => rebuilt.push(1));
  const second = r.host.remountProject("alpha", () => rebuilt.push(2));
  await r.answer(3);
  await r.answer(2);
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.deepEqual(rebuilt, [2]);
  assert.equal(r.host.cached("alpha").n, 3);
});

test("a rebuild that mounts only one pane drops the port of the pane it left out", async () => {
  const r = rig();
  await openAlpha(r);
  const a = r.host.adopt("pane-a", "alpha", "main");
  const b = r.host.adopt("pane-b", "alpha", "side");
  const paneA = bindPaneDispose(pane(a.port), "pane-a", r.host);
  const paneB = bindPaneDispose(pane(b.port), "pane-b", r.host);
  r.host.track("pane-a", paneA);
  r.host.track("pane-b", paneB);
  const remounting = r.host.remountProject("alpha", () => {
    paneA.dispose();
    paneB.dispose();
    const next = r.host.adopt("pane-a", "alpha", "main");
    r.host.track("pane-a", bindPaneDispose(pane(next.port), "pane-a", r.host));
  });
  await r.answer(2);
  assert.equal(await remounting, true);
  assert.deepEqual(paneA.events, ["flush"]);
  assert.deepEqual(paneB.events, ["flush"]);
  assert.equal(a.port.disposed, false);
  assert.equal(b.port.disposed, true);
  assert.equal(r.host.portOf("pane-a"), a.port);
  assert.equal(r.host.portOf("pane-b"), null);
  assert.equal(r.host.paneOf("pane-b"), null);
});

test("a rebuild that throws leaves no living slot without a pane", async () => {
  const r = rig();
  await openAlpha(r);
  const a = r.host.adopt("pane-a", "alpha", "main");
  const b = r.host.adopt("pane-b", "alpha", "side");
  const paneA = bindPaneDispose(pane(a.port), "pane-a", r.host);
  const paneB = bindPaneDispose(pane(b.port), "pane-b", r.host);
  r.host.track("pane-a", paneA);
  r.host.track("pane-b", paneB);
  const remounting = r.host.remountProject("alpha", () => {
    paneA.dispose();
    paneB.dispose();
    throw new Error("boom");
  });
  const failed = assert.rejects(remounting, /boom/);
  await r.answer(2);
  await failed;
  assert.equal(a.port.disposed, true);
  assert.equal(b.port.disposed, true);
  assert.equal(r.host.portOf("pane-a"), null);
  assert.equal(r.host.portOf("pane-b"), null);
  assert.equal(r.host.paneOf("pane-a"), null);
  assert.equal(r.host.paneOf("pane-b"), null);
});

test("changing collection replaces only that pane's port, after the old pane has flushed", async () => {
  const r = rig();
  await openAlpha(r);
  const first = r.host.adopt("pane-a", "alpha", "main");
  const other = r.host.adopt("pane-b", "alpha", "main");
  const item = bindPaneDispose(pane(first.port), "pane-a", r.host);
  r.host.track("pane-a", item);
  item.dispose();
  const next = r.host.adopt("pane-a", "alpha", "side");
  assert.equal(first.port.disposed, true);
  assert.equal(next.port.canvas, "side");
  assert.equal(next.viewKey, paneViewKey("workspace:alpha", "alpha~side", "pane-a"));
  assert.equal(other.port.disposed, false);
  assert.equal(r.host.portOf("pane-b").canvas, "main");
});
