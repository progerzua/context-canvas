// A source that cannot be opened does not fail the model in resolve:"partial".
// resolve:true, and the static build that calls resolveModel with no mode, still fail on the same words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalize } from "../lib/describe.mjs";
import { buildReview } from "../lib/build.mjs";
import { loadProject, projectPageData } from "../lib/project.mjs";
import { pageData } from "../lib/render.mjs";
import { resolveModel } from "../lib/source.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const REPO = join(ROOT, "examples", "fixture", "repo");

function review(over) {
  const raw = {
    format: "canvas-review/1", id: "t",
    sources: { main: { repo: REPO, head: "v2" } },
    blocks: [{ id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 9]] }],
    tours: [],
    ...over,
  };
  const r = normalize(raw, { baseDir: "/tmp" });
  assert.deepEqual(r.errors, [], r.errors.join("\n"));
  return r.model;
}

test("one unresolved git head leaves the project open and the static build still fails", async () => {
  const root = mkdtempSync(join(tmpdir(), "canvas-partial-"));
  try {
    const repo = join(root, "repo");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    writeFileSync(join(repo, "ok.py"), "def ok():\n    return 1\n");
    execFileSync("git", ["-C", repo, "add", "ok.py"]);
    execFileSync("git", ["-C", repo, "-c", "user.email=t@example.com", "-c", "user.name=Test", "commit", "-q", "-m", "ok"]);
    const sha = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

    const reviewDir = join(root, "old");
    mkdirSync(reviewDir);
    const reviewFile = join(reviewDir, "review.json");
    writeFileSync(reviewFile, JSON.stringify({
      format: "canvas-review/1", id: "old", title: "Старе",
      sources: { main: { repo, head: "no-such-ref" } },
      blocks: [
        { id: "C1", kind: "code", path: "ok.py", lines: [[1, 2]] },
        { id: "E1", kind: "explain", title: "Навіщо", html: "<p>Пояснення лишається.</p>" },
      ],
      tours: [{ id: "walk", title: "Огляд", steps: [{ title: "Крок", focus: ["C1:1-2"], caption: "Тур лишається." }] }],
    }));
    const projectFile = join(root, "project.json");
    writeFileSync(projectFile, JSON.stringify({
      format: "canvas-project/1", id: "p", title: "Часткове",
      sources: { main: { repo, head: "HEAD" } },
      authors: { author: "Автор" },
      imports: [{ review: "old/review.json", as: "old" }],
      blocks: [
        { id: "C1", kind: "code", path: "ok.py", lines: [[1, 2]] },
        { id: "E1", kind: "explain", title: "Своє", html: "<p>Своє пояснення.</p>" },
        { id: "N1", kind: "comment", author: "author", html: "<p>[[old/C1:1-2]]</p>" },
      ],
      canvases: [{ id: "a", title: "A", placements: ["C1", "E1", "N1", "old/C1", "old/E1"] }],
    }));

    const strict = loadProject(projectFile, { resolve: true });
    assert.equal(strict.model, null);
    assert.ok(strict.errors.some(e => /no-such-ref/.test(e)), strict.errors.join("\n"));

    const built = buildReview(reviewFile);
    assert.ok(built.errors.some(e => /no-such-ref/.test(e)), built.errors.join("\n"));
    assert.equal(built.index, undefined);

    const partial = loadProject(projectFile, { resolve: "partial" });
    assert.deepEqual(partial.errors, [], partial.errors.join("\n"));
    const good = partial.model.blocks.find(b => b.gid === "C1").block;
    const bad = partial.model.blocks.find(b => b.gid === "old/C1").block;
    assert.equal(good.origin.sha, sha);
    assert.match(good.origin.sha, /^[0-9a-f]{40}$/);
    assert.deepEqual(good.segments[0].lines.map(l => l.text), ["def ok():", "    return 1"]);
    assert.equal(good.unresolved, undefined);
    assert.equal(bad.segments, undefined);
    assert.equal(bad.unresolved.reason, "unavailable-address");
    assert.equal(bad.unresolved.message, built.errors[0]);
    assert.match(bad.unresolved.message, /sources\.main\.head: "no-such-ref" is not a commit/);
    assert.ok(strict.errors.includes(`old: ${bad.unresolved.message}`));
    const tour = partial.model.namespaces.old.model.tours[0];
    assert.equal(tour.steps[0].caption, "Тур лишається.");
    assert.equal(tour.steps[0].focus[0].block, "C1");

    const page = await projectPageData(partial.model);
    assert.deepEqual(page.errors, []);
    const badPage = page.data.blocks.find(b => b.id === "old/C1");
    const explain = page.data.blocks.find(b => b.id === "old/E1");
    const own = page.data.blocks.find(b => b.id === "C1");
    assert.equal(badPage.provenance, null);
    assert.deepEqual(badPage.unavailable, bad.unresolved);
    assert.deepEqual(badPage.segments, []);
    assert.match(explain.html, /Пояснення лишається/);
    assert.equal(explain.unavailable, undefined);
    assert.equal(explain.provenance.sha, null);
    assert.equal(own.provenance.sha, sha);
    assert.equal(own.segments[0].lines[0].text, "def ok():");
    assert.equal(own.unavailable, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("inline segments of a source that did not resolve stay as written", () => {
  const seg = [{ start: 1, lines: [{ n: 1, text: "kept", added: false }] }];
  const model = review({
    sources: { main: { repo: REPO, head: "no-such-ref" } },
    blocks: [
      { id: "C1", kind: "code", path: "shop/pricing.py", lines: [[1, 1]] },
      { id: "S1", kind: "code", path: "shop/pricing.py", segments: seg },
    ],
    tours: [{ id: "t", steps: [{ focus: ["C1:1"], caption: "Тур." }] }],
  });
  assert.deepEqual(resolveModel(model, { partial: true }).errors, []);
  assert.equal(model.blocks[0].segments, undefined);
  assert.match(model.blocks[0].unresolved.message, /no-such-ref/);
  assert.deepEqual(model.blocks[1].segments, seg);
  assert.equal(model.blocks[1].unresolved, undefined);
  assert.equal(model.tours[0].steps[0].caption, "Тур.");

  const strict = review({ sources: { main: { repo: REPO, head: "no-such-ref" } }, tours: [] });
  const errors = resolveModel(strict).errors;
  assert.match(errors[0], /no-such-ref/);
  assert.equal(strict.blocks[0].unresolved, undefined);
});

test("a renamed file or a range past the end unresolves that block in partial and stays an error when strict", () => {
  const missing = {
    blocks: [
      { id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 9]] },
      { id: "C2", kind: "code", path: "shop/none.py", lines: [[1, 2]] },
    ],
    tours: [{ id: "t", steps: [{ focus: ["C2:1-2"], caption: "Файл зник після rebase." }] }],
  };
  const model = review(missing);
  assert.deepEqual(resolveModel(model, { partial: true }).errors, []);
  const good = model.blocks.find(b => b.id === "C1");
  const bad = model.blocks.find(b => b.id === "C2");
  assert.ok(good.segments[0].lines.length);
  assert.equal(good.unresolved, undefined);
  assert.equal(bad.segments, undefined);
  assert.equal(bad.unresolved.reason, "unavailable-address");
  assert.match(bad.unresolved.message, /"shop\/none\.py" does not exist at v2/);
  assert.equal(model.tours[0].steps[0].caption, "Файл зник після rebase.");
  const page = pageData(model);
  assert.deepEqual(page.errors, []);
  const pageBad = page.data.blocks.find(b => b.id === "C2");
  assert.equal(pageBad.provenance, null);
  assert.deepEqual(pageBad.unavailable, bad.unresolved);
  assert.deepEqual(pageBad.segments, []);
  assert.equal(page.data.blocks.find(b => b.id === "C1").unavailable, undefined);
  const strict = review(missing);
  const errors = resolveModel(strict).errors;
  assert.equal(strict.blocks.find(b => b.id === "C2").unresolved, undefined);
  assert.ok(errors.includes(bad.unresolved.message), errors.join("\n"));

  const past = {
    blocks: [
      { id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 9], [20, 99]] },
      { id: "C2", kind: "code", path: "shop/pricing.py", lines: [[1, 2]] },
    ],
    tours: [{ id: "t", steps: [{ focus: ["C1:20-99"], caption: "Хвіст обрізано." }] }],
  };
  const cut = review(past);
  assert.deepEqual(resolveModel(cut, { partial: true }).errors, []);
  const cutBlock = cut.blocks.find(b => b.id === "C1");
  assert.equal(cutBlock.segments, undefined);
  assert.equal(cutBlock.unresolved.reason, "incomplete-range");
  assert.match(cutBlock.unresolved.message, /lines\[1\]: 20–99 is past the end of shop\/pricing\.py, which has 23 lines/);
  assert.ok(cut.blocks.find(b => b.id === "C2").segments.length);
  assert.equal(cut.tours[0].steps[0].caption, "Хвіст обрізано.");
  const cutPage = pageData(cut).data.blocks.find(b => b.id === "C1");
  assert.equal(cutPage.provenance, null);
  assert.equal(cutPage.unavailable.reason, "incomplete-range");
  assert.deepEqual(cutPage.segments, []);
  const cutStrict = review(past);
  const cutErrors = resolveModel(cutStrict).errors;
  assert.equal(cutStrict.blocks.find(b => b.id === "C1").unresolved, undefined);
  assert.ok(cutErrors.includes(cutBlock.unresolved.message), cutErrors.join("\n"));
});

test("a missing base keeps the head's lines in partial and stays an error when strict", () => {
  const over = {
    sources: { main: { repo: REPO, base: "no-such-base", head: "v2" } },
    blocks: [{ id: "C1", kind: "code", path: "shop/pricing.py", lines: [[8, 9]] }],
    tours: [],
  };
  const model = review(over);
  assert.deepEqual(resolveModel(model, { partial: true }).errors, []);
  const block = model.blocks[0];
  assert.equal(block.unresolved, undefined);
  assert.deepEqual(block.segments[0].lines.map(l => l.n), [8, 9]);
  assert.ok(block.segments[0].lines.every(l => l.added === false));
  assert.match(block.origin.sha, /^[0-9a-f]{40}$/);
  assert.equal(model.sources.main.baseSha, null);
  assert.match(model.sources.main.baseNote, /sources\.main\.base: "no-such-base" is not a commit/);
  assert.match(pageData(model).data.blocks[0].note, /no-such-base/);
  const strict = review(over);
  const errors = resolveModel(strict).errors;
  assert.equal(strict.blocks[0].unresolved, undefined);
  assert.equal(errors[0], model.sources.main.baseNote);
});

test("a missing folder or repository is unresolved only in partial mode", () => {
  const folder = review({ sources: { main: { dir: "/tmp/canvas-partial-no-such-dir" } }, blocks: [{ id: "C1", kind: "code", path: "a.py", lines: [[1, 1]] }] });
  assert.deepEqual(resolveModel(folder, { partial: true }).errors, []);
  assert.match(folder.blocks[0].unresolved.message, /folder not found/);
  const folderStrict = review({ sources: { main: { dir: "/tmp/canvas-partial-no-such-dir" } }, blocks: [{ id: "C1", kind: "code", path: "a.py", lines: [[1, 1]] }] });
  assert.match(resolveModel(folderStrict).errors[0], /folder not found/);
  assert.equal(folderStrict.blocks[0].unresolved, undefined);

  const repo = review({ sources: { main: { repo: "/tmp/canvas-partial-no-such-repo", head: "HEAD" } } });
  assert.deepEqual(resolveModel(repo, { partial: true }).errors, []);
  assert.match(repo.blocks[0].unresolved.message, /repository not found/);
  const repoStrict = review({ sources: { main: { repo: "/tmp/canvas-partial-no-such-repo", head: "HEAD" } } });
  assert.match(resolveModel(repoStrict).errors[0], /repository not found/);
  assert.equal(repoStrict.blocks[0].unresolved, undefined);
});
