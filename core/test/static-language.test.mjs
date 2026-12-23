// Check static authoring and pure labels without playing tours in Chrome.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { buildReview } from "../lib/build.mjs";
import { tourNextLabel } from "../frontend/dist/pure/tour.js";
import { endLabel } from "../frontend/dist/pure/wires.js";

test("English is opt-in for static chrome and preserves authored content", () => {
  const title = "Мітки · Далі › · Skip";
  const input = {
    format: "canvas-review/1", id: "lang", title,
    authors: { a: "Автор" },
    blocks: [
      { id: "E1", kind: "explain", title, html: "<p>Рух Далі ›</p>" },
      { id: "T1", kind: "text", content: "Кроки ▾" },
      { id: "Q1", kind: "comment", author: "a", label: title, html: "<p>Нотатка</p>" },
    ],
    tours: [{ id: "walk", title, steps: [{ title, caption: title, focus: ["E1"] }] }],
  };
  const original = buildReview(input, { baseDir: "." });
  const uk = buildReview(input, { lang: "uk", baseDir: "." });
  const en = buildReview(input, { lang: "en", baseDir: "." });
  assert.deepEqual(original.errors, []);
  assert.deepEqual(en.errors, []);
  assert.equal(original.index, uk.index);
  assert.match(uk.index, /<html lang="uk">/);
  assert.match(en.index, /<html lang="en" data-static-review>/);
  assert.match(en.split, /<html lang="en" data-static-review>/);
  assert.deepEqual(en.data, uk.data);
  assert.deepEqual(en.model, uk.model);
  assert.equal(en.data.tours[0].steps[0].caption, title);
  assert.match(en.data.blocks[0].html, /Рух Далі/);
});

test("invalid language is a CLI usage error, including --check", () => {
  for (const suffix of [["--lang", "fr"], ["--lang"]]) {
    const res = spawnSync(process.execPath, ["core/build.mjs", "examples/demo-a", "--check", ...suffix], { encoding: "utf8" });
    assert.equal(res.status, 2);
    assert.match(res.stderr, /--lang en or --lang uk/);
  }
});

test("English navigation labels preserve tour titles, targets and ranges", () => {
  assert.equal(tourNextLabel(0, 2, false, null, true), "Next · part 2 ›");
  assert.equal(tourNextLabel(0, 1, false, null, true), "Next ›");
  assert.equal(tourNextLabel(0, 1, true, "Далі", true), "Next tour · Далі ›");
  assert.equal(tourNextLabel(0, 1, true, null, true), "Finish ✓");
  const t = { from: "Q1", ref: "C1:12-13", block: "C1", a: 12, b: 13 };
  assert.equal(endLabel(t, "comment", "comment", true), "comment Q1");
  assert.equal(endLabel(t, "code", "comment", true), "code C1 · 12–13");
});
