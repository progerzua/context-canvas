// The release ZIP of the renderer: what it holds, and that its CLI runs from a clean folder without npm.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;

test("the ZIP: the CLI, both schemas, the project license, every bundled package's license and the integration guide", t => {
  const work = mkdtempSync(join(tmpdir(), "canvas package "));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const out = join(work, "release");
  const log = execFileSync(process.execPath, [join(root, "scripts/package-renderer.mjs"), out], { encoding: "utf8" });
  const zip = `context-canvas-renderer-${version}.zip`;
  assert.deepEqual(readdirSync(out).sort(), ["canvas-review-1.1.schema.json", "canvas-review-1.schema.json", zip].sort(), "the schemas also go next to the ZIP");
  assert.match(log, /sha256: [0-9a-f]{64}/);

  const clean = join(work, "unpacked here");
  mkdirSync(clean);
  execFileSync("unzip", ["-q", join(out, zip), "-d", clean]);
  const files = readdirSync(clean).sort();
  const licenses = files.filter(f => /^LICENSE-.+\.txt$/.test(f));
  assert.deepEqual(files.filter(f => !licenses.includes(f)), ["INTEGRATION.md", "LICENSE", "canvas-build.mjs", "canvas-review-1.1.schema.json", "canvas-review-1.schema.json"]);
  assert.ok(licenses.includes("LICENSE-diff.txt"), "jsdiff is bundled: its license ships");
  assert.match(readFileSync(join(clean, "LICENSE-diff.txt"), "utf8"), /BSD 3-Clause License/);
  if (licenses.includes("LICENSE-prismjs.txt")) assert.match(readFileSync(join(clean, "LICENSE-prismjs.txt"), "utf8"), /MIT License|Permission is hereby granted/);
  for (const s of ["canvas-review-1.schema.json", "canvas-review-1.1.schema.json"]) {
    assert.ok(readFileSync(join(clean, s)).equals(readFileSync(join(root, "schemas", s))), s);
    assert.ok(readFileSync(join(out, s)).equals(readFileSync(join(root, "schemas", s))), s);
  }

  // From the unpacked folder: no npm, no PATH, no node_modules anywhere near.
  const opts = { cwd: clean, encoding: "utf8", env: { ...process.env, NODE_PATH: "", PATH: "" } };
  const cli = (...a) => spawnSync(process.execPath, [join(clean, "canvas-build.mjs"), ...a], opts);
  const write = (file, raw) => { writeFileSync(join(clean, file), JSON.stringify(raw)); return file; };
  const text = format => ({ format, id: "z", blocks: [{ id: "T1", kind: "text", content: "one\n", lines: "all" }] });
  assert.equal(cli(write("one.json", text("canvas-review/1")), "--check").status, 0);
  assert.equal(cli(write("eleven.json", text("canvas-review/1.1")), "--check").status, 0);
  const diff1 = cli(write("diff.json", { format: "canvas-review/1", id: "d", blocks: [{ id: "D1", kind: "diff", base: null, head: { path: "a" }, hunks: [] }] }), "--check");
  assert.equal(diff1.status, 1);
  assert.match(diff1.stderr, /needs "format": "canvas-review\/1\.1"/);
  assert.equal(cli(write("two.json", text("canvas-review/2")), "--check").status, 1);
});
