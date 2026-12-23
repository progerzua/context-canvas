// The one queue of changes (core/persist hub) over the disk store: GUI and agent commands, manual priority with
// leases, waiting retries, events for subscribers. Fake timers; a real temp folder of projects.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openProjects } from "../persist/node.mjs";
import { createHub } from "../persist/dist/hub.js";

const PROJECT = {
  format: "canvas-project/1", id: "alpha", title: "Alpha",
  blocks: [{ id: "T1", kind: "text", content: "a" }, { id: "T2", kind: "text", content: "b" }],
  canvases: [
    { id: "main", title: "Main", placements: [{ block: "T1", x: 0, y: 0 }, "T2"] },
    { id: "side", title: "Side", placements: ["T1"] },
  ],
};

function setup(t, opts) {
  const root = mkdtempSync(join(tmpdir(), "canvas-hub-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "alpha"));
  writeFileSync(join(root, "alpha", "project.json"), JSON.stringify(PROJECT));
  let now = 1000;
  const timers = [];
  const clock = {
    now: () => now,
    after(ms, fn) { const t = { at: now + ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; },
  };
  const advance = ms => {
    now += ms;
    for (const t of timers) if (t.live && t.at <= now) { t.live = false; t.fn(); }
  };
  const store = openProjects(root);
  const hub = createHub(store, clock, opts);
  const events = [];
  hub.subscribe(e => events.push(e));
  return { root, store, hub, events, advance };
}
const GUI = { role: "gui", session: "page-1" };
const AGENT = { role: "agent", session: "cli-1" };
const on = (kind, id, canvas, extra = {}) => ({ kind, id, project: "alpha", canvas, ...extra });
const move = (id, canvas, block, expect, to) => on("move", id, canvas, { block, expect, to });
const settled = async p => { let done = false; p.then(() => { done = true; }); await new Promise(r => setImmediate(r)); return done; };

test("subscribers get every confirmed snapshot; the answer goes to the initiator", async t => {
  const { hub, events } = setup(t);
  const out = await hub.submit(move("m1", "main", "T1", { x: 0, y: 0 }, { x: 5, y: 5 }), GUI);
  assert.equal(out.result.ok, true);
  assert.deepEqual(events, [{ type: "snapshot", canvas: "alpha~main", snapshot: out.snapshot }]);
  // A refusal changes nothing, so no event.
  assert.equal((await hub.submit(move("m2", "main", "T1", { x: 0, y: 0 }, { x: 9, y: 9 }), AGENT)).result.reason, "stale");
  assert.equal(events.length, 1);
  await hub.submit({ kind: "canvas.create", id: "c1", project: "alpha", title: "New" }, AGENT);
  assert.deepEqual(events.slice(1).map(e => e.type).sort(), ["projects", "snapshot"]);
});

test("manual priority: the agent waits while the reader drags, then acts on the reader's result", async t => {
  const { hub, store, events } = setup(t);
  const h = hub.hold("alpha", "main", "T1", GUI.session);
  assert.equal(h.ok, true);
  assert.deepEqual(events.at(-1), { type: "hold", canvas: "alpha~main", held: true });

  // The agent saw T1 at (0,0); its command waits instead of racing the drag.
  const agent = hub.submit(move("a1", "main", "T1", { x: 0, y: 0 }, { x: 900, y: 900 }), AGENT);
  const other = hub.submit(on("pin.add", "a2", "side", { pin: { id: "k", x: 0, y: 0, note: "" } }), { role: "agent", session: "cli-2" });
  assert.equal(await settled(agent), false);
  assert.equal((await other).result.ok, true, "another canvas is not held");
  assert.deepEqual(hub.status("alpha", "main"), { leases: 1, waiting: 1 });

  // The reader drops the block: the move lands, the lease ends, then the agent's command runs and is stale.
  const drop = await hub.submit(move("g1", "main", "T1", { x: 0, y: 0 }, { x: 40, y: 40 }), GUI);
  assert.equal(drop.result.ok, true);
  const a = await agent;
  assert.equal(a.result.reason, "stale");
  assert.deepEqual(a.result.current, { manual: { x: 40, y: 40 } });
  assert.deepEqual(store.getSnapshot("alpha", "main").placements.T1, { manual: { x: 40, y: 40 } });
  assert.deepEqual(hub.status("alpha", "main"), { leases: 0, waiting: 0 });
});

test("a lease ends on cancel (release), on session close and on timeout; renewals are capped", async t => {
  const { hub, advance } = setup(t, { holdTtlMs: 1000, holdMaxMs: 2500 });
  const a = hub.hold("alpha", "main", "T1", "p1");
  const w1 = hub.submit(on("pin.add", "x1", "main", { pin: { id: "k1", x: 0, y: 0, note: "" } }), AGENT);
  assert.equal(hub.release(a.lease, "someone-else"), false);
  assert.equal(await settled(w1), false);
  assert.equal(hub.release(a.lease, "p1"), true);
  assert.equal((await w1).result.ok, true);

  hub.hold("alpha", "main", "T1", "p2");
  const w2 = hub.submit(on("pin.add", "x2", "main", { pin: { id: "k2", x: 0, y: 0, note: "" } }), AGENT);
  hub.closeSession("p2");
  assert.equal((await w2).result.ok, true);

  hub.hold("alpha", "main", "T1", "p3");
  const w3 = hub.submit(on("pin.add", "x3", "main", { pin: { id: "k3", x: 0, y: 0, note: "" } }), AGENT);
  advance(900); hub.hold("alpha", "main", "T1", "p3");      // renewed while the drag goes on
  advance(900); hub.hold("alpha", "main", "T1", "p3");
  assert.equal(await settled(w3), false);
  advance(800);                                              // 2600 ms since the start: past the cap
  assert.equal((await w3).result.ok, true);
});

test("the agent keeps its own order; a lost answer of a waiting command is retried once", async t => {
  const { hub, store } = setup(t);
  hub.hold("alpha", "main", "T2", GUI.session);
  const first = hub.submit(on("pin.add", "q1", "main", { pin: { id: "k1", x: 0, y: 0, note: "1" } }), AGENT);
  // Its next command is for a free canvas, but it waits behind the first one.
  const second = hub.submit(on("pin.add", "q2", "side", { pin: { id: "k2", x: 0, y: 0, note: "2" } }), AGENT);
  const retry = hub.submit(on("pin.add", "q1", "main", { pin: { id: "k1", x: 0, y: 0, note: "1" } }), AGENT);
  const reused = await hub.submit(on("pin.add", "q1", "main", { pin: { id: "zz", x: 0, y: 0, note: "1" } }), AGENT);
  assert.equal(reused.result.reason, "id-reused");
  assert.equal(await settled(second), false);
  hub.closeSession(GUI.session);
  assert.deepEqual(await retry, await first);
  assert.equal((await second).result.ok, true);
  assert.equal(store.getSnapshot("alpha", "main").pins.length, 1, "applied once");
  // A retry after the answer was lost on the way: the store gives the same answer.
  assert.deepEqual((await hub.submit(on("pin.add", "q1", "main", { pin: { id: "k1", x: 0, y: 0, note: "1" } }), AGENT)).result, (await first).result);
});

test("the reader is never held back, and with no lease the agent acts at once", async t => {
  const { hub } = setup(t);
  assert.equal((await hub.submit(on("pin.add", "n1", "main", { pin: { id: "k1", x: 0, y: 0, note: "" } }), AGENT)).result.ok, true);
  hub.hold("alpha", "main", "T1", "p1");
  assert.equal((await hub.submit(on("pin.add", "n2", "main", { pin: { id: "k2", x: 0, y: 0, note: "" } }), { role: "gui", session: "p2" })).result.ok, true);
  assert.equal(hub.hold("alpha", "nope", "T1", "p1").reason, "unknown-canvas");
  assert.equal(hub.hold("alpha", "main", "T1", "bad session!").reason, "bad-request");
});

test("two leases on one canvas: the agent waits until the last one ends", async t => {
  const { hub, events } = setup(t);
  const a = hub.hold("alpha", "main", "T1", "p1");
  const b = hub.hold("alpha", "main", "T2", "p2");
  assert.equal(events.filter(e => e.type === "hold").length, 1, "held once, not per lease");
  const w = hub.submit(on("pin.add", "x1", "main", { pin: { id: "k1", x: 0, y: 0, note: "" } }), AGENT);
  hub.release(a.lease, "p1");
  assert.equal(await settled(w), false, "the other drag still goes on");
  hub.release(b.lease, "p2");
  assert.equal((await w).result.ok, true);
  assert.deepEqual(events.filter(e => e.type === "hold").map(e => e.held), [true, false]);
});
