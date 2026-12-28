// The complete review.json examples of the integration guide are valid: by the schema of their format and by the
// loader (no Git is read here; a Git example's sources and lines are checked by --check against a real repository).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { loadReview } from "../lib/describe.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ajv = new Ajv2020({ strict: true });
const schemas = Object.fromEntries(["1", "1.1"].map(v => [`canvas-review/${v}`, ajv.compile(JSON.parse(readFileSync(join(root, `schemas/canvas-review-${v}.schema.json`), "utf8")))]));

test("every full review.json in INTEGRATION.md passes its schema and the loader", () => {
  const text = readFileSync(join(root, "docs/INTEGRATION.md"), "utf8");
  const docs = [...text.matchAll(/```json\n([\s\S]*?)\n```/g)].map(m => m[1]).filter(j => j.trimStart().startsWith("{") && j.includes('"format"')).map(j => JSON.parse(j));
  assert.deepEqual(docs.map(d => d.format), ["canvas-review/1", "canvas-review/1.1", "canvas-review/1.1"]);
  for (const d of docs) {
    const v = schemas[d.format];
    assert.ok(v(d), `${d.id}: ${ajv.errorsText(v.errors)}`);
    assert.deepEqual(loadReview(d, { baseDir: root }).errors, [], d.id);
  }
  const frozen = loadReview(docs[1], { baseDir: root }).model;
  assert.deepEqual(frozen.links.map(l => `${l.block}:${l.side}:${l.a}`), ["D1:base:121", "D1:head:121"]);
});

test("every Diff block snippet in FORMAT.md and INTEGRATION.md copies as is: it passes the 1.1 schema and the loader", () => {
  const snippets = [];
  for (const file of ["docs/FORMAT.md", "docs/INTEGRATION.md"]) {
    const text = readFileSync(join(root, file), "utf8");
    for (const [, body] of text.matchAll(/```json\n([\s\S]*?)\n```/g)) {
      if (!/"kind"\s*:\s*"diff"/.test(body)) continue;
      // A full review, a single block, or several blocks written one after another.
      let parsed;
      try { parsed = [JSON.parse(body)]; } catch { parsed = body.split(/\n(?=\{)/).map(part => JSON.parse(part)); }
      for (const p of parsed) snippets.push({ file, value: p });
    }
  }
  const blocks = snippets.filter(s => !("format" in s.value));
  assert.ok(blocks.length >= 3, `Diff block snippets found: ${blocks.length}`);
  // Each block alone in a 1.1 review with one git source (the loader checks the description; no Git is read).
  for (const { file, value } of snippets) {
    const review = "format" in value ? value : {
      format: "canvas-review/1.1", id: "snippet",
      sources: { main: { repo: "repo", base: "v-base", head: "v-head" } },
      blocks: [value],
    };
    const v = schemas[review.format];
    assert.ok(v(review), `${file} ${value.id ?? review.id}: ${ajv.errorsText(v.errors)}`);
    assert.deepEqual(loadReview(review, { baseDir: root }).errors, [], `${file} ${value.id ?? review.id}`);
  }
});
