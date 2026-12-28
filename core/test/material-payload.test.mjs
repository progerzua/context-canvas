// Shown material against the origin an address expected. The stamp is not an input.
// Bundled from source so the shared reading import resolves; the pure outDir would not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const bundled = buildSync({
  absWorkingDir: join(dirname(fileURLToPath(import.meta.url)), "..", ".."),
  entryPoints: ["core/frontend/pure/material-payload.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const { materialPayload } = await import("data:text/javascript;base64," + Buffer.from(bundled.outputFiles[0].text).toString("base64"));

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "fedcba9876543210fedcba9876543210fedcba98";
const provenance = { namespace: "", sourceId: "main", path: "shop/pricing.py", sha: SHA };
const address = (over = {}) => ({
  project: "p", collection: "a", block: "C1", range: { a: 135, b: 136 }, expected: provenance, ...over,
});
const code = (over = {}) => ({
  id: "C1", kind: "code", path: "shop/pricing.py", lang: "py", stamp: SHA.slice(0, 7), provenance,
  segments: [
    { start: 135, lines: [{ n: 135, text: "alpha" }, { n: 136, text: "beta" }] },
    { start: 140, lines: [{ n: 140, text: "omega" }] },
  ],
  ...over,
});

test("the same gid, lines and stamp with another full SHA is unavailable and nothing is substituted", () => {
  const payload = materialPayload(code(), address({ expected: { ...provenance, sha: OTHER } }));
  assert.equal(payload.status, "unavailable");
  assert.equal(payload.reason, "revision-changed");
  assert.equal(payload.segments, undefined);
  assert.equal(materialPayload(code({ stamp: "deadbee" }), address()).revision, SHA);
});

test("a text without git matches a null revision, and a missing origin does not invent one", () => {
  const plain = { namespace: "", sourceId: null, path: "", sha: null };
  const explain = { id: "E1", kind: "explain", title: "Чому", html: "<p>текст</p>", provenance: plain };
  const ok = materialPayload(explain, address({ block: "E1", range: null, expected: plain }));
  assert.equal(ok.status, "ready");
  assert.equal(ok.kind, "html");
  assert.equal(ok.html, "<p>текст</p>");
  const missing = materialPayload(code({ provenance: null }), address());
  assert.equal(missing.status, "unavailable");
  assert.equal(missing.reason, "no-git");
});

test("a source that did not resolve keeps its own reason instead of a no-git reading", () => {
  const message = 'sources.main.head: "no-such-ref" is not a commit in /repo';
  const payload = materialPayload(code({
    provenance: null,
    unavailable: { reason: "unavailable-address", message },
  }), address());
  assert.equal(payload.status, "unavailable");
  assert.equal(payload.reason, "unavailable-address");
  assert.equal(payload.message, message);
});

test("a range that the block does not show in full is refused", () => {
  const payload = materialPayload(code(), address({ range: { a: 135, b: 137 } }));
  assert.equal(payload.status, "unavailable");
  assert.equal(payload.reason, "incomplete-range");
});

test("a damaged saved Block address cannot open unchecked code or break the pane", () => {
  for (const data of [{ expected: null }, { expected: undefined }, { expected: { ...provenance, sha: null } },
    { range: { a: 136, b: 135 } }, { range: {} }]) {
    assert.equal(materialPayload(code(), address(data)).status, "unavailable", JSON.stringify(data));
  }
});

test("the compiled pure module loads in Node like the other pure modules (core/frontend/state/dist bridge)", async () => {
  const compiled = await import("../frontend/dist/pure/material-payload.js");
  const other = address({ expected: { ...provenance, sha: OTHER } });
  assert.deepEqual(compiled.materialPayload(code(), other), materialPayload(code(), other));
  assert.deepEqual(compiled.materialPayload(code(), address()), materialPayload(code(), address()));
});
