// The synthetic example of wave 4 (examples/links): it loads with its code, tour t fits Collection a, and the
// model's links are the ones api.md describes (the functions of core/state/links.ts are tested on it later).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../lib/project.mjs";
import { projectInput, validateTour } from "../state/dist/collection.js";

const EX = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "examples", "links");
const load = p => {
  const r = loadProject(join(EX, "projects", p, "project.json"), { resolve: true });
  assert.deepEqual(r.errors, []);
  return r.model;
};
const edges = m => m.links.map(l => `${l.from}→${l.to}${l.a !== undefined ? `:${l.a}-${l.b}` : ""}${l.chip ? " see" : ""}`);

test("examples/links: the links of p and q, tour t on collection a", () => {
  const p = load("p");
  assert.deepEqual(edges(p), [
    "Q1→C1:20-22", "Q1→T1:14-15", "Q1→C1:20-22", "Q1→C1:13-13",
    "C1→E1", "E1→C1:21-21", "E1→Q1", "E1→R1 see", "T1→C1:20-22", "R1→T1:14-15", "N1→C1:8-9",
    "ns/Q1→ns/C1:8-9",
  ]);
  assert.deepEqual(edges(load("q")), ["Q1→C1:14-15"]);
  const a = p.canvases.find(c => c.id === "a");
  assert.equal(a.placements.includes("R1"), false, "R1 is outside collection a");
  const tour = validateTour(projectInput(p).value, "a", null, JSON.parse(readFileSync(join(EX, "tour-t.json"), "utf8")));
  assert.equal(tour.ok, true, JSON.stringify(tour));
  assert.deepEqual(tour.value.steps.filter(s => s.block === "C1").map(s => s.occurrence), ["c-wide", "c-narrow"]);
  assert.equal(tour.value.steps.some(s => s.block === "T1"), false, "T1 is not in the tour");
});
