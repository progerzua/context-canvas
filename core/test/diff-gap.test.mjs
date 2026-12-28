// The label of a gap between two hunks of a Diff block: how many lines of each side are not shown
// (core/state/diff.ts skippedBetween, drawn by core/frontend/render-dom.ts). A side with no lines in a hunk is
// numbered by the line it comes after, which matters most with "context": 0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { skippedBetween, normalizeDiff } from "../state/dist/diff.js";
import { readGitDiff } from "../lib/diff-git.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const H = (baseStart, baseLines, headStart, headLines) => ({ baseStart, baseLines, headStart, headLines });

test("the gap of a context-0 diff with an insertion at the start and a deletion at the end", () => {
  // git: @@ -0,0 +1 @@ then @@ -5 +5,0 @@ — base lines 1–4 are head lines 2–5, four on each side.
  assert.deepEqual(skippedBetween(H(0, 0, 1, 1), H(5, 1, 5, 0)), { base: 4, head: 4 });
  // Two changed lines with context 3: 10–16 / 10–17, then 30–36 / 31–37: lines 17–29 / 18–30 between.
  assert.deepEqual(skippedBetween(H(10, 7, 10, 8), H(30, 7, 31, 7)), { base: 13, head: 13 });
  // A deletion (head side empty) and then an insertion (base side empty).
  // base 3–4 removed (head empty after line 2), then head 8 inserted after base 9: base 5–9 / head 3–7 between.
  assert.deepEqual(skippedBetween(H(3, 2, 2, 0), H(9, 0, 8, 1)), { base: 5, head: 5 });
  // Adjacent hunks leave nothing between them.
  assert.deepEqual(skippedBetween(H(1, 1, 1, 1), H(2, 1, 2, 1)), { base: 0, head: 0 });
});

// A real git diff with context 0: an insertion at the start, a change in the middle, deletions in the middle and
// at the end, an insertion in the middle. Between any two hunks the same unchanged lines are skipped on both sides,
// and their count is read from the rows themselves.
test("on a real git diff -U0, both sides skip the same lines, as many as the rows leave out", () => {
  const repo = mkdtempSync(join(tmpdir(), "gap-repo-"));
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", env }).trim();
  try {
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, "f.txt"), lines.join("\n") + "\n"); git("add", "-A"); git("commit", "-q", "-m", "base");
    const baseSha = git("rev-parse", "HEAD");
    const head = ["new first", ...lines.slice(0, 7), "line 8 changed", ...lines.slice(8, 11), ...lines.slice(13, 15), "inserted", ...lines.slice(15, 18)];
    writeFileSync(join(repo, "f.txt"), head.join("\n") + "\n"); git("commit", "-q", "-am", "head");
    const r = readGitDiff({ repo, baseSha, headSha: git("rev-parse", "HEAD"), paths: { base: "f.txt", head: "f.txt" }, context: 0 });
    assert.equal(r.error, undefined);
    const hunks = normalizeDiff(r.pair).model.hunks;
    assert.ok(hunks.length >= 4, `hunks: ${hunks.length}`);
    const nums = (h, side) => h.rows.map(x => x[side]).filter(n => n !== null);
    for (let i = 1; i < hunks.length; i++) {
      const gap = skippedBetween(hunks[i - 1], hunks[i]);
      assert.equal(gap.base, gap.head, `hunks ${i - 1}→${i}: the same unchanged lines on both sides`);
      for (const side of ["base", "head"]) {
        const a = nums(hunks[i - 1], side), b = nums(hunks[i], side);
        if (a.length && b.length) assert.equal(gap[side], Math.min(...b) - Math.max(...a) - 1, `hunks ${i - 1}→${i} ${side}`);
      }
    }
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("the page labels the gap with these counts", async () => {
  const out = buildSync({ absWorkingDir: ROOT, bundle: true, format: "esm", platform: "neutral", write: false,
    stdin: { resolveDir: join(ROOT, "core/frontend"), contents: 'export { mountBlocks } from "./render-dom.ts";' } });
  const { mountBlocks } = await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));
  class El { constructor() { this.dataset = {}; this.className = ""; this.innerHTML = ""; this.style = {}; this.classList = { add() {} }; } querySelector() { return null; } insertAdjacentHTML() {} }
  const prev = globalThis.document;
  globalThis.document = { createElement: () => new El() };
  try {
    const block = { id: "D1", kind: "diff", provenance: null, lang: "", status: "modify", origin: "git",
      base: { path: "f.txt", sha: "a".repeat(40) }, head: { path: "f.txt", sha: "b".repeat(40) },
      hunks: [
        { ...H(0, 0, 1, 1), rows: [{ rowId: "h1", base: null, head: 1, text: "new first", change: "add" }] },
        { ...H(5, 1, 5, 0), rows: [{ rowId: "b5", base: 5, head: null, text: "line 5", change: "del" }] },
      ] };
    const els = mountBlocks([block], [], { insertBefore() {} }, {}, false);
    const labels = [...els.D1.innerHTML.matchAll(/class="seglabel gap" data-t="([^"]*)"/g)].map(m => m[1]);
    assert.equal(labels.length, 1);
    assert.match(labels[0], /base \+4, head \+4 → base 5, head 5/);
  } finally { globalThis.document = prev; }
});
