// The browser checks of beta.4 belong to the regression run (npm run check): two writings of one address, the
// block-drag lock of a Static Canvas, and Diff display with copy. Each runs without arguments on a clean copy after
// npm run fixture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const check = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts.check;

test("npm run check runs the anchors, lock and Diff copy browser checks, after npm test", () => {
  const steps = check.split("&&").map(s => s.trim());
  assert.equal(steps[0], "npm test");
  for (const tool of ["cdp_anchors", "cdp_lock", "cdp_diff_copy"]) {
    assert.ok(existsSync(join(ROOT, "core/tools", `${tool}.mjs`)), `${tool}.mjs exists`);
    assert.ok(steps.includes(`node core/tools/${tool}.mjs`), `${tool} is a step of check, without arguments`);
  }
});
