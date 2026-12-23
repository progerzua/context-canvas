// The GUI host (core/persist host): open / remount / reset share one generation counter, so out-of-order answers of
// /api/page never mount an old request over a newer one, and a late error never covers a working page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHost } from "../persist/dist/host.js";

/** A host over mocks: page requests wait until the test answers them, in any order. */
function rig() {
  const requests = [];                 // { project, n, resolve, reject }
  const ports = [], panes = [], said = [];
  let subs = 0, n = 0;
  const host = createHost({
    fetchPage(project) {
      const k = ++n;
      return new Promise((resolve, reject) => requests.push({ project, n: k, resolve: () => resolve({ data: { project, n: k } }), reject }));
    },
    forCanvas(project, canvas) {
      const p = { project, canvas, disposed: false, subscribe() { subs++; let on = true; return () => { if (on) { on = false; subs--; } }; }, dispose() { this.disposed = true; } };
      ports.push(p);
      return p;
    },
    mount(data, port, viewKey) {
      const p = { data, port, viewKey, disposed: false, getView: () => ({ x: 1 }), dispose() { this.disposed = true; } };
      panes.push(p);
      return p;
    },
    saveView() {},
    say(text) { said.push(text); },
    onRev() {},
  });
  const answer = async k => { requests.find(r => r.n === k).resolve(); await new Promise(r => setImmediate(r)); };
  const fail = async k => { const r = requests.find(x => x.n === k); r.reject(Object.assign(new Error("HTTP 500"), { details: ["boom"] })); await new Promise(r => setImmediate(r)); };
  const live = () => panes.filter(p => !p.disposed);
  const livePorts = () => ports.filter(p => !p.disposed);
  return { host, requests, ports, panes, said, answer, fail, live, livePorts, subs: () => subs };
}

const ORDERS = [[3, 2, 1], [1, 2, 3], [2, 1, 3]];
for (const order of ORDERS) {
  test(`A → B → A answered ${order.join(",")}: only the latest A is mounted, one pane, one port, one subscription`, async () => {
    const r = rig();
    r.host.open("alpha", "main");      // 1: A
    r.host.open("alpha", "side");      // 2: B
    r.host.open("alpha", "main");      // 3: A again
    for (const k of order) await r.answer(k);
    assert.deepEqual(r.panes.map(p => p.data.n), [3], "only request 3 was mounted");
    assert.equal(r.live().length, 1);
    assert.equal(r.livePorts().length, 1);
    assert.equal(r.subs(), 1);
    assert.deepEqual(r.host.current(), { project: "alpha", canvas: "main" });
  });
}

test("a late error of a superseded request never shows over the working page", async () => {
  const r = rig();
  r.host.open("alpha", "main");        // 1: will fail, last
  r.host.open("alpha", "main");        // 2
  await r.answer(2);
  await r.fail(1);
  assert.ok(!r.said.some(t => t.includes("HTTP 500")), JSON.stringify(r.said));
  assert.equal(r.live().length, 1);
  assert.equal(r.panes[0].data.n, 2);
  // The latest request's own error is shown.
  r.host.open("alpha", "side");        // 3
  await r.fail(3);
  assert.ok(r.said.at(-1).includes("HTTP 500"));
  assert.equal(r.live().length, 0, "the page it replaced was released");
});

test("a remount (new block) and a reset in flight lose to a later open of another canvas", async () => {
  const r = rig();
  r.host.open("alpha", "main");        // 1
  await r.answer(1);
  r.host.remount("alpha");             // 2: catalog
  r.host.reset("alpha", "main");       // 3: server state went back
  r.host.open("alpha", "side");        // 4: B
  for (const k of [4, 3, 2]) await r.answer(k);
  assert.deepEqual(r.panes.map(p => [p.data.n, p.disposed]), [[1, true], [4, false]]);
  assert.equal(r.live()[0].port.canvas, "side");
  assert.equal(r.host.remounts(), 0);
});

test("after all of it the old generations' ports are disposed and one subscription is left", async () => {
  const r = rig();
  r.host.open("alpha", "main"); await r.answer(1);
  r.host.remount("alpha"); await r.answer(2);
  r.host.open("alpha", "side");
  r.host.open("alpha", "main");
  r.host.remount("alpha");             // ignored: nothing is mounted at this moment
  await r.answer(4); await r.answer(3);
  r.host.reset("alpha", "main"); await r.answer(5);
  assert.equal(r.live().length, 1);
  assert.equal(r.livePorts().length, 1);
  assert.equal(r.subs(), 1);
  assert.ok(r.ports.slice(0, -1).every(p => p.disposed), "every older port is disposed");
  assert.equal(r.host.remounts(), 2, "the remount and the reset of a mounted pane both went through");
  assert.equal(r.live()[0].port, r.host.port(), "a remount keeps the port");
});
