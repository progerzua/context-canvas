// The browser-check runner must never report success without checking every review it was given.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RUNNER = join(dirname(fileURLToPath(import.meta.url)), "..", "tools", "run_checks.mjs");
const run = (jobs, ...reviews) => spawnSync("node", [RUNNER, ...reviews], { env: { ...process.env, ...(jobs === undefined ? {} : { CANVAS_JOBS: jobs }) }, encoding: "utf8" });

// Found in 9ae13d6: CANVAS_JOBS=oops started no workers and exited 0 without a single check.
for (const bad of ["oops", "0", "-2", "2.5", "", " "]) test(`CANVAS_JOBS=${JSON.stringify(bad)} is refused (exit 2), nothing reported as passed`, () => {
  const r = run(bad, "/tmp/missing-canvas-review");
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /CANVAS_JOBS must be a positive integer/);
});

test("a review that cannot be built is a failure (exit 1), for any number of jobs", () => {
  for (const jobs of [undefined, "1", "3", "7"]) {
    const r = run(jobs, "/tmp/missing-canvas-review-a", "/tmp/missing-canvas-review-b");
    assert.equal(r.status, 1, `CANVAS_JOBS=${jobs}: ` + r.stdout + r.stderr);
    assert.match(r.stdout, /=== \/tmp\/missing-canvas-review-a[\s\S]*=== \/tmp\/missing-canvas-review-b/);   // both reported, in order
  }
});
