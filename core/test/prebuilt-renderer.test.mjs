// Exercise the actual release file from an unrelated working directory with no npm install.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const examples = join(root, "examples");

test("prebuilt CLI checks and renders offline, matching the development build", t => {
  const cwd = mkdtempSync(join(tmpdir(), "canvas renderer "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const vendor = join(cwd, "vendor");
  const bin = join(vendor, "canvas-build.mjs");
  execFileSync(process.execPath, [join(root, "scripts/build-renderer.mjs"), "vendor"], { cwd });
  assert.deepEqual(readdirSync(vendor), ["canvas-build.mjs"]);
  const opts = { cwd, encoding: "utf8", stdio: "pipe", env: { ...process.env, NODE_PATH: "", PATH: "" } };
  const run = (...args) => execFileSync(process.execPath, [bin, ...args], opts);

  mkdirSync(join(cwd, "review"));
  const description = join(cwd, "review/review.json");
  writeFileSync(description, JSON.stringify({
    format: "canvas-review/1", id: "bad", blocks: [{id:"E1", kind:"explain", html:"[[C8:3]]"}],
  }));
  const bad = spawnSync(process.execPath, [bin, "review", "--check"], opts);
  assert.equal(bad.status, 1, bad.stderr);
  assert.match(bad.stderr, /C8/);

  // A relative input, a nested body and a body-relative image, with no Git, npm or PATH.
  writeFileSync(join(cwd, "review/diagram.svg"), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  mkdirSync(join(cwd, "review/explain"));
  writeFileSync(join(cwd, "review/explain/intro.md"), "## Test\n\n![diagram](../diagram.svg)");
  writeFileSync(description, JSON.stringify({
    format: "canvas-review/1", id: "intro", blocks: [{id:"E1", kind:"explain", file:"explain/intro.md"}],
  }));
  assert.match(run("review", "--check"), /ok · review intro/);
  assert.ok(!existsSync(join(cwd, "review/out")));
  run("review/review.json");
  assert.match(readFileSync(join(cwd, "review/out/index.html"), "utf8"), /data:image\/svg\+xml;base64,/);

  function compare(fixture, args, withGit) {
    const input = join(examples, fixture);
    const actual = join(cwd, "release output");
    const expected = join(cwd, "dev output");
    execFileSync(process.execPath, [join(root, "core/build.mjs"), input, ...args, "--out", expected], {cwd});
    execFileSync(process.execPath, [bin, input, ...args, "--out", actual], withGit ? {cwd} : opts);
    for (const name of ["index.html", "split.html", "model.json"]) {
      assert.ok(readFileSync(join(actual, name)).equals(readFileSync(join(expected, name))), fixture + " " + name);
    }
  }
  compare("agent-hub", [], false);
  compare("agent-hub", ["--lang", "en"], false);
  if (existsSync(join(examples, "fixture/repo/.git"))) compare("demo-a", [], true);
});
