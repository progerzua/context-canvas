// Task 3: the page data and the page built from a description.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadReview, normalize } from "../lib/describe.mjs";
import { resolveModel } from "../lib/source.mjs";
import { pageData, renderPage, renderSplit, expandLinks, markdown, chipText, tourLinks, frontendScript } from "../lib/render.mjs";
import { storageKeys } from "../frontend/dist/pure/keys.js";
import { formatTourHash, parseTourHash } from "../frontend/dist/pure/tour.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TEMPLATE = readFileSync(join(ROOT, "core", "template.html"), "utf8");
const SPLIT = readFileSync(join(ROOT, "core", "split.html"), "utf8");
const built = d => { const r = loadReview(join(ROOT, "examples", d, "review.json")); assert.deepEqual(resolveModel(r.model).errors, []); return pageData(r.model); };
const DATA_OF = html => JSON.parse(html.slice(html.indexOf("const DATA = ") + 13, html.indexOf(";\n", html.indexOf("const DATA = "))));

test("links: [[ref|text]], [[ref]] and [[see:X]]", () => {
  assert.equal(expandLinks("a [[C1:8-9|money()]] b"), 'a <span class="ref" data-ref="C1:8-9">C1 · 8–9</span>money() b');
  assert.equal(expandLinks("[[C2]]"), '<span class="ref" data-ref="C2">C2</span>');
  assert.equal(expandLinks("[[see:Q1]]"), '<i class="bid">Q1</i>');
  assert.equal(chipText("C3:7"), "C3 · 7");
});

test("markdown subset", () => {
  const h = markdown("# T\n\nA **b** and `c<d>` [[C1:2]].\n\n- one\n- two\n\n```\nx < y\n```\n![alt](p.png)");
  assert.match(h, /<h3>T<\/h3>/);
  assert.match(h, /<p>A <b>b<\/b> and <code>c&lt;d&gt;<\/code> \[\[C1:2\]\]\.<\/p>/);
  assert.match(h, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.match(h, /<pre><code>x &lt; y<\/code><\/pre>/);
  assert.match(h, /<img src="p.png" alt="alt">/);
});

test("page data keeps the display stamp and records the full origin of the shown material", () => {
  const { data } = built("demo-a");
  const c1 = data.blocks.find(b => b.id === "C1");
  const e1 = data.blocks.find(b => b.id === "E1");
  assert.equal(c1.stamp, "ab1c4f5");
  assert.match(c1.provenance.sha, /^[0-9a-f]{40}$/);
  assert.equal(c1.provenance.sha.slice(0, 7), c1.stamp);
  assert.notEqual(c1.provenance.sha, c1.stamp);
  assert.equal(c1.provenance.namespace, "");
  assert.equal(typeof c1.provenance.path, "string");
  assert.ok(c1.provenance.path.length > 0);
  assert.deepEqual(e1.provenance, { namespace: "", sourceId: null, path: "", sha: null });

  const short = "ab1c4f5";
  const full = "ab1c4f50123456789abcdef0123456789abcdef0";
  const model = {
    review: { id: "t", title: "t", storageKey: "t" },
    authors: {}, groups: {}, tours: [], layout: null, arrange: null, file: "<object>",
    sources: { main: { name: "main", type: "git", headSha: null } },
    blocks: [{
      id: "C1", kind: "code", path: "a.py", lang: "py", refs: [], stamp: short,
      segments: [{ start: 1, lines: [{ n: 1, text: "x" }] }],
      origin: { type: "git", source: "main", path: "a.py", sha: short }, source: "main",
    }],
  };
  const unresolved = pageData(model);
  assert.equal(unresolved.data.blocks[0].stamp, short);
  assert.equal(unresolved.data.blocks[0].provenance, null);
  model.sources.main.headSha = full;
  model.blocks[0].origin.sha = full;
  const resolved = pageData(model);
  assert.equal(resolved.data.blocks[0].stamp, short);
  assert.equal(resolved.data.blocks[0].provenance.sha, full);
});

test("demo-a: the page carries code, an explanation with an embedded local image, and a comment with links", () => {
  const { data, errors } = built("demo-a");
  assert.deepEqual(errors, []);
  const e1 = data.blocks.find(b => b.id === "E1"), q1 = data.blocks.find(b => b.id === "Q1"), c1 = data.blocks.find(b => b.id === "C1");
  assert.match(e1.html, /<img src="data:image\/svg\+xml;base64,/);
  assert.match(e1.html, /data-ref="C1:8-9"/);
  assert.match(q1.html, /<ul class="refs"><li><span class="ref" data-ref="C1:12-13">C1 · 12–13<\/span> округлення в line_total<\/li>/);
  assert.equal(c1.stamp, "ab1c4f5");
  assert.equal(data.commitLine, "код на ab1c4f5 · зміни 17b4e31..ab1c4f5");
  assert.deepEqual(data.tours[0].steps[2].focus, ["Q1", ["C1", 12, 13], ["C2", 17, 19]]);
});

test("demo-b: Markdown body, step note, groups from data", () => {
  const { data } = built("demo-b");
  const e1 = data.blocks.find(b => b.id === "E1");
  assert.match(e1.html, /<p>Перевірки введення/);
  assert.match(e1.html, /<i class="bid">Q1<\/i>/);
  assert.equal(e1.width, "wide");
  assert.equal(data.tours[0].steps[1].note, "Прив'язку питання до рядка обрали ми.");
  assert.equal(data.groups.validation.place, "left");
});

// Review of task 3 by Architect: a code block's own "refs" were dropped on the way to the page.
test("a code block's refs reach the page and the link list", () => {
  const { data } = built("demo-b");
  const c1 = data.blocks.find(b => b.id === "C1");
  assert.match(c1.html, /<ul class="refs"><li><span class="ref" data-ref="C2:21-22">C2 · 21–22<\/span> та сама перевірка для знижки<\/li><\/ul>/);
  const r = loadReview(join(ROOT, "examples", "demo-b", "review.json"));
  assert.ok(r.model.links.some(l => l.from === "C1" && l.block === "C2" && l.a === 21 && l.b === 22));
  assert.ok(!data.blocks.find(b => b.id === "C2").html, "a code block without refs carries no html");
});

test("the page: title, author colours, storage key; no legacy review leftovers in the core template", () => {
  const { data } = built("demo-a");
  const html = renderPage(TEMPLATE, data);
  assert.match(html, /<title>Shop · гроші в Decimal<\/title>/);
  assert.match(html, /--au-reviewer: #8250df;/);
  assert.match(html, /--au-reviewer: #b392f0;/);
  assert.match(html, /\.a-reviewer \{ --c: var\(--au-reviewer\); \}/);
  assert.deepEqual(DATA_OF(html).review, { id: "shop-money", title: "Shop · гроші в Decimal", storageKey: "canvas:shop-money" });
  assert.doesNotMatch(TEMPLATE, /legacy-demo|legacyreviewer|"E1"|data-tour="base"/i);
  const split = renderSplit(SPLIT, data);
  assert.match(split, /location\.replace\("index\.html\?split=1" \+ location\.hash\)/);
  assert.match(html, /bootStandaloneSplit\(DATA\.review\.storageKey\)/);
  assert.doesNotMatch(split, /legacy-demo/);
});

test("storage keys: per review by default; an explicit storageKey keeps a legacy key (legacy review: legacy-demo-canvas:layout:v1)", () => {
  // The page derives every key via storageKeys from DATA.review.storageKey; this pins that formula.
  assert.match(frontendScript(), /storageKeys\([^,]+?\.review\.storageKey/);
  assert.deepEqual(storageKeys("legacy-demo-canvas", false, null, null), {
    key: "legacy-demo-canvas",
    layout: "legacy-demo-canvas:layout:v1",
    pins: "legacy-demo-canvas:pins:v1",
    toured: "legacy-demo-canvas:toured:v1",
    view: null,
    imported: "legacy-demo-canvas:imported:v1",
  });
  assert.deepEqual(storageKeys("project:shop", true, "canvas-app:demo", "shop~overview"), {
    key: "canvas-app:demo:canvas:shop~overview",
    layout: "canvas-app:demo:canvas:shop~overview:layout:v1",
    pins: "canvas-app:demo:canvas:shop~overview:pins:v1",
    toured: "canvas-app:demo:canvas:shop~overview:toured:v1",
    view: "canvas-app:demo:view:shop~overview:v1",
    imported: "canvas-app:demo:canvas:shop~overview:imported:v1",
  });
  const r = normalize({ format: "canvas-review/1", id: "legacy-demo", storageKey: "legacy-demo-canvas", blocks: [{ id: "E1", kind: "explain", html: "x" }] }, { baseDir: "/tmp" });
  assert.equal(r.model.review.storageKey, "legacy-demo-canvas");
});

test("a layout.json exported by the page is read back as baked positions", () => {
  const dir = mkdtempSync(join(tmpdir(), "canvas-layout-"));
  writeFileSync(join(dir, "layout.json"), JSON.stringify({ version: 1, review: "x", commit: "abc", positions: { E1: { x: 10, y: -20 } } }));
  const r = normalize({ format: "canvas-review/1", id: "x", layout: "layout.json", blocks: [{ id: "E1", kind: "explain", html: "x" }] }, { baseDir: dir });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.model.layout, { E1: { x: 10, y: -20 } });
});

test("data cannot break out of the script tag", () => {
  const { data } = built("demo-a");
  data.review.title = "</script><script>alert(1)</script>";
  const html = renderPage(TEMPLATE, data);
  assert.equal(html.split("</script>").length, TEMPLATE.split("</script>").length);
  assert.match(html, /<title>&lt;\/script&gt;/);
});

test("a missing or remote image is reported with its place", () => {
  const dir = mkdtempSync(join(tmpdir(), "canvas-img-"));
  const raw = { format: "canvas-review/1", id: "i", authors: { a: "A" },
    blocks: [{ id: "Q1", kind: "comment", author: "a", html: '<img src="nope.png"><img src="https://x.invalid/a.png">' }] };
  writeFileSync(join(dir, "review.json"), JSON.stringify(raw));
  const r = loadReview(join(dir, "review.json"));
  assert.deepEqual(resolveModel(r.model).errors, []);
  const { errors, warnings } = pageData(r.model);
  assert.match(errors[0], /^blocks\[0\] \(Q1\)\.html: image nope\.png not found/);
  assert.match(warnings[0], /remote/);
});

test("authors without a colour get one from the palette", () => {
  const r = normalize({ format: "canvas-review/1", id: "p", authors: { a: "A", b: { name: "B" } },
    blocks: [{ id: "Q1", kind: "comment", author: "a", html: "x" }] }, { baseDir: "/tmp" });
  const { data } = pageData(r.model);
  assert.ok(data.authors.every(a => /^#/.test(a.light) && /^#/.test(a.dark)));
  assert.notEqual(data.authors[0].light, data.authors[1].light);
});

// Tours are not run in a browser. Their targets are checked by the build; here, the deep links.
test("tour deep links: one per step, in the form the page reads and writes", () => {
  const bundle = frontendScript();
  assert.match(bundle, /formatTourHash\(location\.hash/);
  assert.match(bundle, /parseTourHash\(location\.hash\)/);
  for (const d of ["demo-a", "demo-b"]) {
    const { data } = built(d);
    const links = tourLinks(data);
    assert.equal(links.length, data.tours.reduce((n, t) => n + t.steps.length, 0));
    for (const l of links) {
      const hashPart = "#" + l.href.split("#")[1];
      const parsed = parseTourHash(hashPart);
      assert.ok(parsed, l.href);
      assert.equal(formatTourHash("#focus=C1", parsed.id, parsed.stepIndex), hashPart);
      const t = data.tours.find(t => t.id === parsed.id);
      assert.ok(t && t.steps[parsed.stepIndex], l.href);
      for (const f of t.steps[parsed.stepIndex].focus) assert.ok(data.blocks.some(b => b.id === (Array.isArray(f) ? f[0] : f)), `${l.href}: ${f}`);
    }
  }
  assert.equal(tourLinks(built("demo-b").data)[1].href, "index.html#tour=checks&step=2");
});
