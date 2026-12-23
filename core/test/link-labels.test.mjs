// The model's links carry the author's label and how the link was written (refs, inline, markup, see), in the
// order they are written: what PageData.links and the link index are built from (core/state/links.ts LinkInput).
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../lib/project.mjs";
import { scanInline } from "../lib/describe.mjs";

const EX = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "examples", "links");
const shape = l => [l.from, l.to, l.a ?? null, l.b ?? null, l.label, l.origin];

test("examples/links: every link of p and of the imported review has its label and origin", () => {
  const r = loadProject(join(EX, "projects", "p", "project.json"), { resolve: false });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.model.links.map(shape), [
    ["Q1", "C1", 20, 22, "межа знижки", "refs"],
    ["Q1", "T1", 14, 15, "тест на суму кошика", "refs"],
    ["Q1", "C1", 20, 22, "межа знижки", "inline"],
    ["Q1", "C1", 13, 13, "сумою рядка", "inline"],
    ["C1", "E1", null, null, "порядок застосування", "refs"],
    ["E1", "C1", 21, 21, "перевірку межі", "inline"],
    ["E1", "Q1", null, null, "питання", "inline"],
    ["E1", "R1", null, null, "", "see"],
    ["T1", "C1", 20, 22, "оновлення суми", "refs"],
    ["R1", "T1", 14, 15, "тест", "refs"],
    ["N1", "C1", 8, 9, "", "markup"],
    ["ns/Q1", "ns/C1", 8, 9, "money()", "inline"],
  ]);
});

test("scanInline: the order of the text, a bare link without a label, both chip forms as see", () => {
  const html = '<p><span class="ref" data-ref="C2:3">C2 · 3</span> then [[C1:1-2| перший ]] and [[C3]], <i class="bid">C4</i> [[see:C5]]</p>';
  assert.deepEqual(scanInline(html, "x").map(l => [l.block, l.label, l.origin, l.chip === true]), [
    ["C2", "", "markup", false],
    ["C1", "перший", "inline", false],
    ["C3", "", "inline", false],
    ["C4", "", "see", true],
    ["C5", "", "see", true],
  ]);
});
