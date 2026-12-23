// PageData.links is the project's links as written (LinkInput). One record per writing.
// The folded lists, which drop a see chip and merge a repeated edge, are not built here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject, projectPageData } from "../lib/project.mjs";
import { pageLinks } from "../lib/render.mjs";
import { buildLinkIndex, linksOf } from "../state/dist/links.js";

const EX = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "examples", "links");

test("a link keeps the label and origin the model already has", () => {
  assert.deepEqual(pageLinks([
    { from: "N1", to: "C1", a: 8, b: 9, label: "", origin: "markup" },
    { from: "Q1", to: "C1", a: 20, b: 22, label: "межа знижки", origin: "refs" },
  ]), [
    { from: "N1", to: "C1", a: 8, b: 9, label: "", origin: "markup" },
    { from: "Q1", to: "C1", a: 20, b: 22, label: "межа знижки", origin: "refs" },
  ]);
});

test("a review link names its target as block, and the page still stores it as to", () => {
  assert.deepEqual(pageLinks([
    { from: "Q1", block: "C1", a: 20, b: 22, label: "межа", origin: "inline" },
    { from: "E1", block: "R1", label: "", chip: true },
  ]), [
    { from: "Q1", to: "C1", a: 20, b: 22, label: "межа", origin: "inline" },
    { from: "E1", to: "R1", label: "", origin: "see" },
  ]);
});

test("examples/links puts every writing on the page, and a see chip stays a see chip", async () => {
  const loaded = loadProject(join(EX, "projects", "p", "project.json"), { resolve: true });
  assert.deepEqual(loaded.errors, []);
  const { data, errors } = await projectPageData(loaded.model);
  assert.deepEqual(errors, []);
  const same = data.links.filter((link) => link.from === "Q1" && link.to === "C1" && link.a === 20 && link.b === 22);
  assert.equal(same.length, 2);
  assert.ok(same.some((link) => link.origin === "refs"));
  assert.ok(same.some((link) => link.origin === "inline"));
  const see = data.links.find((link) => link.from === "E1" && link.to === "R1");
  assert.equal(see.origin, "see");
  assert.equal(see.a, undefined);
  assert.equal(typeof see.label, "string");
  assert.ok(data.links.some((link) => link.from === "ns/Q1" && link.to === "ns/C1"));
  assert.equal(data.links.some((link) => link.from === "L1"), false);
  const index = buildLinkIndex(data.project.id, data.links, data.blocks.map((block) => block.id));
  const members = data.project.canvases.find((canvas) => canvas.id === "a").placements.map((place) => place.block);
  const lists = linksOf(index, "Q1", { members, articleBlocks: ["Q1", "C1", "E1"] });
  assert.deepEqual(lists.outgoing.map((item) => [item.other, item.lines, item.status]), [
    ["C1", { a: 20, b: 22 }, "in-article"],
    ["T1", { a: 14, b: 15 }, "in-collection"],
    ["C1", { a: 13, b: 13 }, "in-article"],
  ]);
  assert.deepEqual(lists.incoming.map((item) => [item.other, item.status]), [["E1", "in-article"]]);
  const explain = linksOf(index, "E1", { members, articleBlocks: ["Q1", "C1", "E1"] });
  assert.equal(explain.outgoing.some((item) => item.other === "R1"), false);
  const block = linksOf(index, "Q1", { members });
  assert.equal(block.outgoing.some((item) => item.status === "in-article"), false);
  assert.equal(block.outgoing.find((item) => item.other === "T1").status, "in-collection");
});
