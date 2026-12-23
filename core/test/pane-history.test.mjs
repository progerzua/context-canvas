// Local Back stack of one pane. A damaged record opens, it does not throw.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PANE_BACK_LIMIT, backRecordCollection, blockReturnCollection, loadReading, readingStorageKey, recall, remember, takeReadingRecord } from "../frontend/dist/pure/pane-history.js";

test("a reading record is kept per collection, and a legacy key migrates once", () => {
  const store = new Map();
  const load = k => store.has(k) ? store.get(k) : null;
  const save = (k, v) => store.set(k, v);
  const drop = k => store.delete(k);
  store.set("workspace-reading:p:pane-a", { at: "legacy" });
  const a = takeReadingRecord(load, save, drop, "p", "a", "pane-a");
  assert.equal(a.key, readingStorageKey("p", "a", "pane-a"));
  assert.equal(a.raw.at, "legacy");
  assert.equal(store.has("workspace-reading:p:pane-a"), false);
  save(readingStorageKey("p", "b", "pane-a"), { at: "b" });
  assert.equal(takeReadingRecord(load, save, drop, "p", "a", "pane-a").raw.at, "legacy");
  assert.equal(takeReadingRecord(load, save, drop, "p", "b", "pane-a").raw.at, "b");
  assert.notEqual(readingStorageKey("p", "a", "pane-a"), readingStorageKey("p", "b", "pane-a"));
  assert.equal(backRecordCollection("a", "b"), "b");
  assert.equal(backRecordCollection("a", "a"), "a");
  assert.equal(backRecordCollection("a", null), "a");
  assert.equal(blockReturnCollection({ kind: "block", address: { collection: "a" } }, "b"), "a");
  assert.equal(blockReturnCollection({ kind: "block", address: { collection: "a" } }, "a"), null);
  assert.equal(blockReturnCollection({ kind: "sequential", state: null }, "b"), null);
});

test("a damaged reading record opens empty", () => {
  for (const raw of [null, [], "x", { back: "nope" }, { back: [{ kind: "diff" }, { kind: "spatial" }, null] }]) {
    const loaded = loadReading(raw);
    assert.equal(loaded.sequential, null);
    assert.equal(loaded.block, null);
  }
  assert.deepEqual(loadReading({ back: [{ kind: "diff" }, { kind: "spatial" }] }).back, [{ kind: "spatial" }]);
});

test("Back is a local stack of at most 20 and a second pop does not invent a place", () => {
  let reading = loadReading(null);
  for (let i = 0; i < PANE_BACK_LIMIT + 1; i++) reading = remember(reading, { kind: "spatial" });
  assert.equal(reading.back.length, PANE_BACK_LIMIT);
  const popped = recall(reading);
  assert.ok(popped);
  assert.deepEqual(popped.place, { kind: "spatial" });
  assert.equal(popped.reading.back.length, PANE_BACK_LIMIT - 1);
  let empty = loadReading(null);
  assert.equal(recall(empty), null);
  const block = remember(empty, { kind: "block", address: { block: "C1" } });
  const back = recall(block);
  assert.deepEqual(back.place, { kind: "block", address: { block: "C1" } });
  assert.equal(recall(back.reading), null);
});
