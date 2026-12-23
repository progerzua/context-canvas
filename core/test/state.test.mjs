// The state contract (core/state/commands.ts, compiled to dist/): projects, canvases, placements and pins change
// only through applyCommand / commit. All of it runs in Node, with no DOM and no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { applyCommand, commit, validateCommand, newer, canvasKey, own, seed, snapshot, slug, fingerprint, DONE_LIMIT } from "../state/dist/commands.js";
import { opId } from "../frontend/dist/pure/ids.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CAT = { sets: { s: ["C1", "E1", "T1", "ns/C2"], other: ["Z1"] } };
const A = canvasKey("p", "a"), B = canvasKey("p", "b");
const fresh = () => seed([{ id: "p", title: "P", set: "s", canvases: [
  { id: "a", title: "A", placements: [{ block: "C1" }, { block: "E1", x: 10, y: 20 }] },
  { id: "b", title: "B", placements: [{ block: "C1", x: 500, y: 0 }] },
] }]);
const on = (kind, id, canvas, extra) => ({ kind, id, project: "p", canvas, ...extra });
const move = (id, canvas, block, expect, to) => on("move", id, canvas, { block, expect, to });
const apply = (s, cmd) => applyCommand(s, cmd, CAT);
const ok = r => { assert.equal(r.result.ok, true, JSON.stringify(r.result)); return r.state; };

test("strict TypeScript: the state module compiles with no errors", () => {
  execFileSync(join(ROOT, "node_modules", ".bin", "tsc"), ["-p", join(ROOT, "core", "state"), "--noEmit"], { stdio: "pipe" });
});

test("seed: projects and canvases from the build, placements with or without manual positions", () => {
  const s = fresh();
  assert.deepEqual(s.projects, [{ id: "p", title: "P", set: "s", canvases: ["a", "b"] }]);
  assert.deepEqual(snapshot(s, A), { rev: 0, placements: { C1: { manual: null }, E1: { manual: { x: 10, y: 20 } } }, pins: [], imported: false, tours: [] });
  assert.equal(snapshot(s, "p~zz"), null);
});

// ---------- move ----------
test("move: applied with rev + 1; pure", () => {
  const s0 = fresh();
  const { state, result } = apply(s0, move("m1", "a", "C1", null, { x: 100, y: 200 }));
  assert.deepEqual(result, { ok: true, kind: "move", id: "m1", canvas: A, rev: 1, block: "C1", placement: { manual: { x: 100, y: 200 } } });
  assert.deepEqual(state.canvases[A].placements.C1, { manual: { x: 100, y: 200 } });
  assert.equal(s0.canvases[A].rev, 0);
  assert.deepEqual(s0.canvases[A].placements.C1, { manual: null });
});
test("move: to null returns a block to automatic placement", () => {
  assert.deepEqual(ok(apply(fresh(), move("m1", "a", "E1", { x: 10, y: 20 }, null))).canvases[A].placements.E1, { manual: null });
});
test("move: stale is refused with the current value; a manual move is never overwritten", () => {
  const s1 = ok(apply(fresh(), move("m1", "a", "C1", null, { x: 100, y: 200 })));
  const r = apply(s1, move("m2", "a", "C1", null, { x: 7, y: 7 }));
  assert.deepEqual({ ok: r.result.ok, kind: r.result.kind, reason: r.result.reason, current: r.result.current, rev: r.result.rev }, { ok: false, kind: "move", reason: "stale", current: { manual: { x: 100, y: 200 } }, rev: 1 });
  assert.deepEqual(r.state.canvases[A].placements.C1, { manual: { x: 100, y: 200 } });
  assert.equal(r.state.canvases[A].rev, 1);
});
test("move: a fractional expected position (from a description) matches", () => {
  const s = fresh(); s.canvases[A].placements.C1 = { manual: { x: 1.5, y: 0 } };
  ok(apply(s, move("m1", "a", "C1", { x: 1.5, y: 0 }, { x: 40, y: 0 })));
});
test("move: unknown canvas, block not on the canvas", () => {
  assert.equal(apply(fresh(), move("m1", "zz", "C1", null, { x: 1, y: 1 })).result.reason, "unknown-canvas");
  assert.equal(apply(fresh(), move("m1", "b", "E1", null, { x: 1, y: 1 })).result.reason, "not-placed");
});

// ---------- ids: retries and reuse ----------
test("a retry with the same id and the same command returns the stored answer and changes nothing", () => {
  const s1 = ok(apply(fresh(), move("m1", "a", "C1", null, { x: 100, y: 200 })));
  const r = apply(s1, { to: { y: 200, x: 100 }, expect: null, block: "C1", canvas: "a", project: "p", id: "m1", kind: "move" });   // keys in another order
  assert.equal(r.state, s1);
  assert.deepEqual(r.result, s1.done.m1.result);
});
test("the same id for a different command is refused (id-reused) and changes nothing; the first answer stays", () => {
  const s1 = ok(apply(fresh(), move("m1", "a", "C1", null, { x: 100, y: 200 })));
  const r = apply(s1, move("m1", "a", "C1", null, { x: 999, y: 999 }));
  assert.deepEqual({ ok: r.result.ok, reason: r.result.reason }, { ok: false, reason: "id-reused" });
  assert.equal(r.state, s1);
  assert.deepEqual(apply(s1, move("m1", "a", "C1", null, { x: 100, y: 200 })).result, s1.done.m1.result);
  const r2 = apply(s1, on("unplace", "m1", "a", { block: "C1" }));
  assert.equal(r2.result.reason, "id-reused");
});
test("refusals are recorded too: a retry of a refused command gets the same refusal", () => {
  const s1 = ok(apply(fresh(), move("m1", "a", "C1", null, { x: 1, y: 1 })));
  const r = apply(s1, move("m2", "a", "C1", null, { x: 2, y: 2 }));
  assert.equal(r.result.reason, "stale");
  assert.deepEqual(apply(r.state, move("m2", "a", "C1", null, { x: 2, y: 2 })).result, r.result);
});
test("A → B → A: a retry of the first command never takes A back; the page ignores older snapshots", () => {
  let s = fresh();
  s = ok(apply(s, move("a1", "a", "C1", null, { x: 1, y: 1 })));
  s = ok(apply(s, move("b1", "b", "C1", { x: 500, y: 0 }, { x: 600, y: 0 })));
  s = ok(apply(s, move("a2", "a", "C1", { x: 1, y: 1 }, { x: 2, y: 2 })));
  const retry = apply(s, move("a1", "a", "C1", null, { x: 1, y: 1 }));
  assert.equal(retry.state, s);
  assert.equal(retry.result.rev, 1);
  assert.equal(s.canvases[A].rev, 2);
  assert.deepEqual(s.canvases[A].placements.C1, { manual: { x: 2, y: 2 } });
  assert.equal(newer({ rev: 2 }, { rev: 1 }), false);
  assert.equal(newer({ rev: 2 }, { rev: 2 }), true);
  assert.equal(newer(null, { rev: 0 }), true);
  assert.deepEqual(s.canvases[B].placements.C1, { manual: { x: 600, y: 0 } });
});
test("ids named like Object.prototype members never reach the prototype", () => {
  for (const id of ["constructor", "__proto__", "toString"]) assert.equal(validateCommand(move(id, "a", "C1", null, { x: 1, y: 1 })).ok, false, id);
  const r = apply(fresh(), move("constructor", "a", "C1", null, { x: 1, y: 1 }));   // bypassing validation
  assert.equal(r.result.ok, true);
  assert.equal(apply(fresh(), move("x1", "a", "constructor", null, { x: 1, y: 1 })).result.reason, "not-placed");
  assert.equal(own({}, "constructor"), undefined);
});

// ---------- place / unplace ----------
test("place: to → there; to null → automatic; to absent and never here → automatic", () => {
  const s = ok(apply(fresh(), on("place", "p1", "b", { block: "E1", to: { x: 5, y: 6 } })));
  assert.deepEqual(s.canvases[B].placements.E1, { manual: { x: 5, y: 6 } });
  assert.deepEqual(ok(apply(fresh(), on("place", "p1", "b", { block: "E1", to: null }))).canvases[B].placements.E1, { manual: null });
  assert.deepEqual(ok(apply(fresh(), on("place", "p1", "b", { block: "E1" }))).canvases[B].placements.E1, { manual: null });
});
test("unplace keeps the block in the project and remembers its position; place without 'to' brings it back there", () => {
  let s = ok(apply(fresh(), on("unplace", "u1", "a", { block: "E1" })));
  assert.equal(own(s.canvases[A].placements, "E1"), undefined);
  assert.deepEqual(s.canvases[A].remembered.E1, { x: 10, y: 20 });
  assert.deepEqual(snapshot(s, B).placements, fresh().canvases[B].placements);                 // the other canvas untouched
  const back = ok(apply(s, on("place", "p1", "a", { block: "E1" })));
  assert.deepEqual(back.canvases[A].placements.E1, { manual: { x: 10, y: 20 } });
  const auto = ok(apply(s, on("place", "p2", "a", { block: "E1", to: null })));                 // explicit null: automatic
  assert.deepEqual(auto.canvases[A].placements.E1, { manual: null });
  const there = ok(apply(s, on("place", "p3", "a", { block: "E1", to: { x: 0, y: 0 } })));
  assert.deepEqual(there.canvases[A].placements.E1, { manual: { x: 0, y: 0 } });
});
test("place: a block of another set, or already on the canvas, is refused", () => {
  assert.equal(apply(fresh(), on("place", "p1", "a", { block: "Z1" })).result.reason, "unknown-block");
  assert.equal(apply(fresh(), on("place", "p1", "a", { block: "C1" })).result.reason, "already-placed");
  assert.equal(apply(fresh(), on("unplace", "u1", "b", { block: "E1" })).result.reason, "not-placed");
});
test("place accepts a namespaced block of the set", () => {
  assert.deepEqual(ok(apply(fresh(), on("place", "p1", "a", { block: "ns/C2" }))).canvases[A].placements["ns/C2"], { manual: null });
});

// ---------- reset ----------
test("reset: all blocks back to automatic, pins stay; refused when the canvas changed meanwhile", () => {
  let s = ok(apply(fresh(), on("pin.add", "q1", "a", { pin: { id: "pin-1", x: 1, y: 2, note: "" } })));
  const r = apply(s, on("reset", "r1", "a", { expectRev: 1 }));
  s = ok(r);
  assert.deepEqual(s.canvases[A].placements, { C1: { manual: null }, E1: { manual: null } });
  assert.equal(s.canvases[A].pins.length, 1);
  assert.equal(apply(s, on("reset", "r2", "a", { expectRev: 1 })).result.reason, "stale");
});

// ---------- pins ----------
test("pins: numbered in order, notes with the expected old text, removal, clearing; one rev with placements", () => {
  let s = fresh();
  s = ok(apply(s, on("pin.add", "q1", "a", { pin: { id: "pin-1", x: 1, y: 2, note: "" } })));
  s = ok(apply(s, on("pin.add", "q2", "a", { pin: { id: "pin-2", x: 3, y: 4, note: "тут" } })));
  assert.deepEqual(s.canvases[A].pins.map(p => [p.id, p.n]), [["pin-1", 1], ["pin-2", 2]]);
  assert.equal(apply(s, on("pin.add", "q3", "a", { pin: { id: "pin-1", x: 0, y: 0, note: "" } })).result.reason, "duplicate-pin");
  s = ok(apply(s, on("pin.note", "q4", "a", { pin: "pin-2", note: "ось тут", expect: "тут" })));
  assert.equal(s.canvases[A].pins[1].note, "ось тут");
  const stale = apply(s, on("pin.note", "q5", "a", { pin: "pin-2", note: "інше", expect: "тут" }));
  assert.deepEqual({ reason: stale.result.reason, current: stale.result.current }, { reason: "stale", current: "ось тут" });
  assert.equal(apply(s, on("pin.remove", "q6", "a", { pin: "nope" })).result.reason, "unknown-pin");
  s = ok(apply(s, on("pin.remove", "q7", "a", { pin: "pin-1" })));
  s = ok(apply(s, on("pin.add", "q8", "a", { pin: { id: "pin-3", x: 0, y: 0, note: "" } })));
  assert.equal(s.canvases[A].pins.at(-1).n, 3);                                                  // numbers are never reused
  s = ok(apply(s, move("m1", "a", "C1", null, { x: 9, y: 9 })));
  assert.equal(s.canvases[A].rev, 6);                                                             // pins and moves share the rev
  assert.equal(apply(s, on("pins.clear", "q9", "a", { expectRev: 5 })).result.reason, "stale");
  s = ok(apply(s, on("pins.clear", "q10", "a", { expectRev: 6 })));
  assert.deepEqual(s.canvases[A].pins, []);
  assert.deepEqual(s.canvases[B].pins, []);
});

// ---------- import.legacy ----------
test("import.legacy: once per canvas; only placed blocks without a manual position; pins follow", () => {
  let s = ok(apply(fresh(), on("pin.add", "q1", "a", { pin: { id: "pin-1", x: 0, y: 0, note: "" } })));
  const cmd = on("import.legacy", "i1", "a", { positions: { C1: { x: 70, y: 80 }, E1: { x: 1, y: 1 }, T1: { x: 2, y: 2 } }, pins: [{ x: 5, y: 5, note: "old" }] });
  const r = apply(s, cmd);
  s = ok(r);
  assert.deepEqual({ positions: r.result.positions, pins: r.result.pins }, { positions: 1, pins: 1 });   // C1 only: E1 is manual, T1 not placed
  assert.deepEqual(s.canvases[A].placements, { C1: { manual: { x: 70, y: 80 } }, E1: { manual: { x: 10, y: 20 } } });
  assert.deepEqual(s.canvases[A].pins.map(p => [p.id, p.n, p.note]), [["pin-1", 1, ""], ["legacy-1", 2, "old"]]);
  assert.equal(apply(s, on("import.legacy", "i2", "a", { positions: {}, pins: [] })).result.reason, "already-imported");
  assert.equal(snapshot(s, A).imported, true);                                                    // the page learns it from the snapshot
  assert.equal(snapshot(s, B).imported, false);
  assert.deepEqual(apply(s, cmd).result, r.result);                                                 // a retry: the same answer
});

test("import.legacy never reuses a pin id: an existing 'legacy-1' keeps its identity through edit and removal", () => {
  // Found by the Architect in 94e6abb: two pins named legacy-1, and removing one removed both.
  let s = ok(apply(fresh(), on("pin.add", "q1", "a", { pin: { id: "legacy-1", x: 1, y: 1, note: "моя" } })));
  s = ok(apply(s, on("import.legacy", "i1", "a", { positions: {}, pins: [{ x: 2, y: 2, note: "стара" }, { x: 3, y: 3, note: "ще стара" }] })));
  const ids = s.canvases[A].pins.map(p => p.id);
  assert.deepEqual(ids, ["legacy-1", "legacy-2", "legacy-3"]);
  assert.equal(new Set(ids).size, ids.length);
  s = ok(apply(s, on("pin.note", "q2", "a", { pin: "legacy-1", note: "змінена", expect: "моя" })));
  assert.deepEqual(s.canvases[A].pins.map(p => p.note), ["змінена", "стара", "ще стара"]);     // only that one
  s = ok(apply(s, on("pin.remove", "q3", "a", { pin: "legacy-1" })));
  assert.deepEqual(s.canvases[A].pins.map(p => [p.id, p.note]), [["legacy-2", "стара"], ["legacy-3", "ще стара"]]);   // only that one
});

// ---------- projects and canvases ----------
test("project.create: by name only, from a known set; ids transliterated and unique", () => {
  let s = fresh();
  const r1 = apply(s, { kind: "project.create", id: "c1", title: "Нова задача", set: "s" }); s = ok(r1);
  const r2 = apply(s, { kind: "project.create", id: "c2", title: "Нова задача", set: "other" }); s = ok(r2);
  assert.deepEqual([r1.result.project, r2.result.project], ["nova-zadacha", "nova-zadacha-2"]);
  assert.deepEqual(s.projects.at(-1), { id: "nova-zadacha-2", title: "Нова задача", set: "other", canvases: [] });
  assert.equal(apply(s, { kind: "project.create", id: "c3", title: "X", set: "nope" }).result.reason, "bad-command");
});
test("canvas.create: an empty named canvas; unknown project refused; ids unique in the project", () => {
  let s = fresh();
  const r = apply(s, { kind: "canvas.create", id: "k1", project: "p", title: "A" }); s = ok(r);
  assert.deepEqual({ project: r.result.project, canvas: r.result.canvas }, { project: "p", canvas: "a-2" });
  assert.deepEqual(snapshot(s, canvasKey("p", "a-2")), { rev: 0, placements: {}, pins: [], imported: false, tours: [] });
  assert.equal(apply(s, { kind: "canvas.create", id: "k2", project: "nope", title: "A" }).result.reason, "unknown-project");
  assert.equal(slug("Дуже довга назва ".repeat(10), new Set()).length <= 40, true);
  assert.equal(slug("constructor", new Set()), "p-constructor");
});

// ---------- persistence ----------
test("commit: a failed write keeps the old state and records nothing; a retry with the same id then succeeds", () => {
  const s0 = fresh(), cmd = on("pin.add", "q1", "a", { pin: { id: "pin-1", x: 1, y: 1, note: "" } });
  const failed = commit(s0, cmd, CAT, () => { throw new Error("quota exceeded"); });
  assert.equal(failed.state, s0);
  assert.deepEqual({ ok: failed.result.ok, kind: failed.result.kind, reason: failed.result.reason, canvas: failed.result.canvas, rev: failed.result.rev }, { ok: false, kind: "pin.add", reason: "storage", canvas: A, rev: 0 });
  assert.match(failed.result.message, /not saved: quota exceeded/);
  assert.equal(own(s0.done, "q1"), undefined);
  let written = null;
  const r = commit(failed.state, cmd, CAT, s => { written = s; });
  assert.equal(r.result.ok, true);
  assert.equal(written, r.state);                                  // the state and the id's answer in one write
  assert.deepEqual(written.done.q1.result, r.result);
  let writes = 0;
  commit(r.state, cmd, CAT, () => writes++);                       // a retry after success: nothing to write
  commit(r.state, { ...cmd, pin: { ...cmd.pin, x: 2 } }, CAT, () => writes++);   // a reused id: nothing to write
  assert.equal(writes, 0);
});
test("store-level commands also go through commit", () => {
  let written = null;
  const r = commit(fresh(), { kind: "project.create", id: "c1", title: "X", set: "s" }, CAT, s => { written = s; });
  assert.equal(r.result.ok, true);
  assert.equal(written.projects.length, 2);
});
test("only the latest results are kept", () => {
  let s = fresh();
  for (let i = 0; i < DONE_LIMIT + 20; i++) s = ok(apply(s, move(`m${i}`, "a", "C1", s.canvases[A].placements.C1.manual, { x: i, y: i })));
  assert.equal(s.doneOrder.length, DONE_LIMIT);
  assert.equal(own(s.done, "m0"), undefined);
});
test("every result names its kind", () => {
  const cmds = [move("a", "a", "C1", null, { x: 1, y: 1 }), on("place", "b", "b", { block: "E1" }), on("unplace", "c", "a", { block: "E1" }), on("reset", "d", "b", { expectRev: 0 }),
    on("pin.add", "e", "a", { pin: { id: "x", x: 0, y: 0, note: "" } }), { kind: "project.create", id: "f", title: "T", set: "s" }, { kind: "canvas.create", id: "g", project: "p", title: "T" }];
  for (const c of cmds) assert.equal(apply(fresh(), c).result.kind, c.kind);
  assert.equal(fingerprint({ b: 1, a: [2, { d: 3, c: 4 }] }), fingerprint({ a: [2, { c: 4, d: 3 }], b: 1 }));
});

// ---------- validation at the boundary ----------
const bad = [
  ["not an object", 5, /must be an object/],
  ["unknown kind", { kind: "jump", id: "x" }, /unknown command kind/],
  ["an extra field", { ...move("x", "a", "C1", null, null), hack: 1 }, /unknown field "hack"/],
  ["a canvas field on a store-level command", { kind: "project.create", id: "x", title: "T", set: "s", canvas: "a" }, /unknown field "canvas"/],
  ["a bad id", move("<x>", "a", "C1", null, null), /"id" must be/],
  ["a reserved project", { ...move("x", "a", "C1", null, null), project: "__proto__" }, /"project" is not a project id/],
  ["a long canvas id", { ...move("x", "a", "C1", null, null), canvas: "c".repeat(65) }, /"canvas" is not a canvas id/],
  ["a lowercase block", move("x", "a", "c1", null, null), /"block" is not a block id/],
  ["move to fractional pixels", move("x", "a", "C1", null, { x: 1.5, y: 2 }), /"to" must be whole pixels/],
  ["place to fractional pixels", on("place", "x", "a", { block: "C1", to: { x: 0.5, y: 0 } }), /"to" must be whole pixels/],
  ["reset without expectRev", on("reset", "x", "a", {}), /"expectRev"/],
  ["pin.add with a bad pin id", on("pin.add", "x", "a", { pin: { id: "a b", x: 0, y: 0, note: "" } }), /"pin.id"/],
  ["pin.add without a note", on("pin.add", "x", "a", { pin: { id: "p1", x: 0, y: 0 } }), /"pin.note"/],
  ["pin.note without expect", on("pin.note", "x", "a", { pin: "p1", note: "n" }), /"note" and "expect"/],
  ["import with a bad position", on("import.legacy", "x", "a", { positions: { C1: { x: "1", y: 2 } }, pins: [] }), /"positions.C1"/],
  ["project without a name", { kind: "project.create", id: "x", title: "  ", set: "s" }, /needs a name/],
  ["canvas without a name", { kind: "canvas.create", id: "x", project: "p", title: "" }, /needs a name/],
];
for (const [name, v, re] of bad) test(`validateCommand refuses: ${name}`, () => {
  const r = validateCommand(v);
  assert.equal(r.ok, false);
  assert.match(r.message, re);
});
test("validateCommand accepts each kind well formed", () => {
  for (const c of [move("x", "a", "money/C1", { x: 1.5, y: 0 }, { x: 1, y: 2 }), on("place", "x", "a", { block: "C1" }), on("place", "x", "a", { block: "C1", to: null }),
    on("unplace", "x", "a", { block: "C1" }), on("reset", "x", "a", { expectRev: 0 }), on("pin.add", "x", "a", { pin: { id: "p1", x: 0.5, y: 1, note: "" } }),
    on("pin.note", "x", "a", { pin: "p1", note: "n", expect: "" }), on("pin.remove", "x", "a", { pin: "p1" }), on("pins.clear", "x", "a", { expectRev: 3 }),
    on("import.legacy", "x", "a", { positions: { C1: { x: 1.5, y: 2 } }, pins: [{ x: 1, y: 1, note: "" }] }),
    { kind: "project.create", id: "x", title: "T", set: "s" }, { kind: "canvas.create", id: "x", project: "p", title: "T" }])
    assert.deepEqual(validateCommand(c), { ok: true, cmd: c }, c.kind);
});

test("the page's command ids stay short and valid whatever the canvas is called", () => {
  for (let i = 0; i < 100; i++) { const id = opId(); assert.ok(id.length <= 120 && validateCommand(move(id, "a", "C1", null, null)).ok, id); }
});
