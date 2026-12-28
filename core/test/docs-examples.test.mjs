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
