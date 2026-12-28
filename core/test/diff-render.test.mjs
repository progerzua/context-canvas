// Tests for render.mjs tokenization (Code + Diff), side-isolated hunk highlighting, CRLF vs lone CR,
// renderTokensHtml safety/fallback, and unified Diff DOM rendering (mountBlocks) using diff-pair fixture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { tokensFit } from "../state/dist/diff.js";
import { buildReview } from "../lib/build.mjs";
import { pageData } from "../lib/render.mjs";
import { tokenizeDiffHunk } from "../lib/highlight-node.mjs";
import { renderTokensHtml, stripTrailingCr } from "../frontend/dist/pure/highlight.js";
import { targetsOf } from "../frontend/dist/pure/targets.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const expectedFixture = JSON.parse(readFileSync(join(ROOT, "core/test/fixtures/diff-pair/expected-models.json"), "utf8"));

const domBundle = buildSync({
  absWorkingDir: ROOT, bundle: true, format: "esm", platform: "neutral", write: false,
  stdin: {
    resolveDir: join(ROOT, "core/frontend"),
    contents: 'export { mountBlocks, blockLabel } from "./render-dom.ts";',
  },
});
const domApi = await import("data:text/javascript;base64," + Buffer.from(domBundle.outputFiles[0].text).toString("base64"));

test("tokenizeDiffHunk isolates base and head sides, resets across hunks, and prefers head for context", () => {
  // Base has an unclosed block comment `/* old`, head adds active code + shared context line.
  const hunk = {
    baseStart: 1, baseLines: 2, headStart: 1, headLines: 2,
    rows: [
      { rowId: "b1", base: 1, head: null, text: "/* removed unclosed comment", change: "del" },
      { rowId: "h1", base: null, head: 1, text: "const active = compute(42);", change: "add" },
      { rowId: "b2.h2", base: 2, head: 2, text: "return active;", change: "context" },
    ],
  };
  const out = tokenizeDiffHunk(hunk, "js");
  assert.equal(out.length, 3);
  for (const r of out) {
    if (r.tokens) assert.equal(tokensFit(r.tokens, r.text), true, `tokensFit failed on ${r.rowId}`);
  }
  assert.ok(out[0].tokens.every(([c]) => c === "com"), "deleted comment line stays com");
  assert.ok(out[1].tokens.some(([c, t]) => c === "kw" && t === "const"), "head add is NOT poisoned by base unclosed /*");
  assert.ok(out[1].tokens.some(([c, t]) => c === "num" && t === "42"));
  assert.ok(out[2].tokens.some(([c, t]) => c === "kw" && t === "return"), "context row takes head tokens, not poisoned base com");
});

test("pageData renders all diff-pair reference models (D1..D12) with provenance null and faithful CRLF tokens", () => {
  const diffBlocks = Object.entries(expectedFixture.models).map(([id, m]) => ({
    id, kind: "diff", refs: [], ...m,
  }));
  const model = {
    review: { id: "diff-pair", title: "Diff Pair", storageKey: "diff-pair" },
    sources: {},
    authors: { reviewer: { key: "reviewer", name: "Reviewer" } },
    groups: {},
    blocks: diffBlocks,
    links: [],
    tours: [],
    layout: null,
    arrange: null,
  };
  const { data, errors } = pageData(model, { lang: "en" });
  assert.deepEqual(errors, []);
  assert.equal(data.blocks.length, diffBlocks.length);

  for (const b of data.blocks) {
    assert.equal(b.kind, "diff");
    assert.equal(b.provenance, null, `${b.id}: provenance must be null`);
    for (const h of b.hunks) {
      for (const r of h.rows) {
        if (r.tokens !== undefined) {
          assert.equal(tokensFit(r.tokens, r.text), true, `${b.id}/${r.rowId}: tokensFit`);
        }
      }
    }
  }
  // D7 (svc/crlf.py): literal CR kept in row.text and tokensFit, stripped on display HTML!
  const d7 = data.blocks.find(b => b.id === "D7");
  assert.ok(d7.hunks[0].rows.every(r => r.text.endsWith("\r")), "D7 keeps literal CR in model/PageData");
  const d7Add = d7.hunks[0].rows.find(r => r.rowId === "h2");
  assert.ok(d7Add.tokens && tokensFit(d7Add.tokens, d7Add.text));
  const d7Html = renderTokensHtml(d7Add.tokens, d7Add.text);
  assert.ok(!d7Html.includes("\r"), "display HTML strips trailing CRLF CR");
  assert.ok(d7Html.includes("20"), d7Html);

  // D10 (pure rename) and D11 (mode-only) keep empty hunks without inventing rows.
  assert.deepEqual(data.blocks.find(b => b.id === "D10").hunks, []);
  assert.deepEqual(data.blocks.find(b => b.id === "D11").hunks, []);
});

test("renderTokensHtml distinguishes CRLF from internal lone CR and falls back safely on bad tokens", () => {
  assert.equal(stripTrailingCr("abc\r"), "abc");
  assert.equal(stripTrailingCr("a\rb"), "a\rb");
  assert.equal(renderTokensHtml([["kw", "const"], ["", " x = 1;\r"]], "const x = 1;\r"), '<span class="t-kw">const</span> x = 1;');
  assert.equal(renderTokensHtml(undefined, "a\rb\r"), "a&#13;b");
  assert.equal(renderTokensHtml([["kw", "wrong"]], "actual <text>"), "actual &lt;text&gt;");
  assert.equal(renderTokensHtml([['kw" onclick="x', "a"]], "a"), "a");
});

test("mountBlocks draws unified Diff with data-row (no data-line), two numberings, +/- markers, EOF, pure rename, and mode-only", () => {
  const created = [];
  class FakeEl {
    constructor(tag) {
      this.tag = tag; this.dataset = {}; this.className = ""; this.innerHTML = "";
      this.style = {}; this.classList = { add() {} };
    }
    querySelector() { return null; }
    insertAdjacentHTML(_pos, html) { this.afterHtml = (this.afterHtml || "") + html; }
  }
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: tag => { const el = new FakeEl(tag); created.push(el); return el; },
  };
  try {
    const diffBlocks = ["D1", "D2", "D6", "D9", "D10", "D11"].map(id => ({
      id, kind: "diff", provenance: null, lang: "", ...expectedFixture.models[id],
    }));
    const targets = [
      { from: "Q1", author: "reviewer", ref: "D1:base:121", key: "D1:base:121", block: "D1", side: "base", a: 121, b: 121 },
      { from: "Q1", author: "reviewer", ref: "D1:head:121", key: "D1:head:121", block: "D1", side: "head", a: 121, b: 121 },
    ];
    const world = { insertBefore() {} };
    const els = domApi.mountBlocks(diffBlocks, targets, world, {}, false);

    // D1: data-row attributes, zero data-line attributes, two numberings, +/- markers, tags on b121 & h121.
    assert.ok(els.D1.innerHTML.includes('data-row="b121"'));
    assert.ok(els.D1.innerHTML.includes('data-row="h121"'));
    assert.ok(els.D1.innerHTML.includes('data-row="b122.h124"'));
    assert.ok(!els.D1.innerHTML.includes("data-line="), "diff rows must never use data-line");
    assert.ok(els.D1.innerHTML.includes('data-nb="121"'));
    assert.ok(els.D1.innerHTML.includes('data-nh="121"'));
    assert.ok(els.D1.innerHTML.includes('data-m="−"'));
    assert.ok(els.D1.innerHTML.includes('data-m="+"'));
    assert.ok(els.D1.innerHTML.includes('data-ref="D1:base:121"'));
    assert.ok(els.D1.innerHTML.includes('data-ref="D1:head:121"'));
    // D2: frozen badge clearly marked unverified.
    assert.ok(els.D2.innerHTML.includes("frozen"));
    // D6: EOF no-newline notice for base.
    assert.ok(els.D6.innerHTML.includes('class="seglabel eof"'));
    // D9: rename shows old -> new path.
    assert.ok(els.D9.innerHTML.includes("svc/before_name.py → svc/after_name.py"));
    // D10 (pure rename) & D11 (mode-only): metadata notice, zero .ln rows invented.
    assert.ok(els.D10.innerHTML.includes('class="diff-empty"'));
    assert.ok(!els.D10.innerHTML.includes("data-row="));
    assert.ok(els.D11.innerHTML.includes('class="diff-empty"'));
    assert.ok(els.D11.innerHTML.includes("100644 → 100755"));
    assert.ok(!els.D11.innerHTML.includes("data-row="));
  } finally {
    globalThis.document = prevDoc;
  }
});

test("WCAG 2.1 AA contrast: every syntax token in styles.css meets >= 4.5:1 on code, added, removed, and highlight backgrounds in both themes", () => {
  const css = readFileSync(join(ROOT, "core/frontend/styles.css"), "utf8");
  const parseVars = block => {
    const m = {};
    for (const [, k, v] of block.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) m[k] = v.trim();
    return m;
  };
  const lightBlock = css.match(/:root\s*\{([^}]+)\}/)[1];
  const darkBlock = css.match(/:root\[data-theme="dark"\][^{]*\{([^}]+)\}/)[1];
  const light = parseVars(lightBlock);
  const dark = parseVars(darkBlock);

  const hex = h => {
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const rgba = s => {
    const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([.\d]+))?\)/);
    return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  };
  const blend = (fg, bg) => {
    const a = fg[3];
    return [0, 1, 2].map(i => fg[i] * a + bg[i] * (1 - a));
  };
  const lum = rgb => {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  };
  const contrast = (a, b) => {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const tokens = ["text", "kw", "str", "com", "num", "fn", "cls", "bi", "self", "dec", "tag", "attr", "var"];
  for (const [name, vars, hlcHex] of [["light", light, "#8250df"], ["dark", dark, "#b392f0"]]) {
    const base = hex(vars["code-bg"]);
    const bgs = [
      ["code-bg", base],
      ["added-bg", blend(rgba(vars["added-bg"]), base)],
      ["removed-bg", blend(rgba(vars["removed-bg"]), base)],
      ["hlc-15%", blend([...hex(hlcHex), 0.15], base)],
    ];
    for (const tok of tokens) {
      assert.ok(vars[tok], `${name}: missing --${tok}`);
      const fg = hex(vars[tok]);
      for (const [bgName, bg] of bgs) {
        const cr = contrast(fg, bg);
        assert.ok(cr >= 4.5, `${name} --${tok} (${vars[tok]}) on ${bgName}: contrast ${cr.toFixed(2)} < 4.5`);
      }
    }
  }
});

test("end-to-end buildReview on real diff-pair fixture: Git D1 and frozen D2 yield identical tokenized hunks, side-aware links, chips, and tour focus", () => {
  const built = buildReview(join(ROOT, "core/test/fixtures/diff-pair/review.json"));
  assert.deepEqual(built.errors, []);
  const { data } = built;
  assert.equal(data.blocks.length, 13);
  const d1 = data.blocks.find(b => b.id === "D1");
  const d2 = data.blocks.find(b => b.id === "D2");
  const q1 = data.blocks.find(b => b.id === "Q1");
  assert.equal(d1.origin, "git");
  assert.equal(d2.origin, "frozen");
  assert.deepEqual(d1.hunks, d2.hunks, "Git D1 and frozen D2 must produce identical tokenized hunks");
  assert.ok(d1.hunks[0].rows.some(r => r.tokens && r.tokens.length > 0), "D1 rows carry Prism Python tokens");
  assert.ok(q1.html.includes('data-ref="D1:base:121"') && q1.html.includes('data-ref="D1:head:121"'));
  assert.ok(q1.html.includes("D1 · base 121") && q1.html.includes("D1 · head 121"));

  const targets = targetsOf(data);
  assert.deepEqual(targets.map(t => ({ ref: t.ref, key: t.key, side: t.side, a: t.a, b: t.b })), [
    { ref: "D1:base:121", key: "D1:base:121", side: "base", a: 121, b: 121 },
    { ref: "D1:head:121", key: "D1:head:121", side: "head", a: 121, b: 121 },
    { ref: "D1:base:122", key: "D1:base:122", side: "base", a: 122, b: 122 },
    { ref: "D1:head:124", key: "D1:head:124", side: "head", a: 124, b: 124 },
  ]);
  assert.deepEqual(data.tours[0].steps[0].focus, [["D1", "base", 121, 121]]);
  assert.deepEqual(data.tours[0].steps[1].focus, [["D1", "head", 121, 123], "Q1"]);
});

test("WCAG 2.1 AA contrast: both line-number columns of a Diff read at >= 4.5:1 on plain, added, removed and focused rows in both themes", () => {
  const css = readFileSync(join(ROOT, "core/frontend/styles.css"), "utf8");
  const vars = block => Object.fromEntries([...block.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map(([, k, v]) => [k, v.trim()]));
  const themes = {
    light: [css.match(/:root\s*\{([^}]+)\}/)[1], css.match(/\.canvas-root\[data-theme="light"\]\s*\{([^}]+)\}/)[1]].map(vars),
    dark: [css.match(/:root\[data-theme="dark"\][^{]*\{([^}]+)\}/)[1], css.match(/:root:not\(\[data-theme="light"\]\)\s*\{([^}]+)\}/)[1]].map(vars),
  };
  // The colour each column's number takes, from the rules themselves: plain rows and focused rows.
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ sels: sel.replace(/\/\*[\s\S]*?\*\//g, "").split(",").map(x => x.trim()), body }));
  const colorOf = sel => {
    const r = rules.filter(x => x.sels.includes(sel)).at(-1);
    assert.ok(r, `a rule for ${sel}`);
    return r.body.match(/(?:^|;)\s*color\s*:\s*var\(--([\w-]+)\)/)[1];
  };
  const hex = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const rgba = s => { const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([.\d]+))?\)/); return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]]; };
  const over = (fg, a, bg) => [0, 1, 2].map(i => fg[i] * a + bg[i] * (1 - a));
  const lum = c => { const f = x => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const pct = sel => +rules.filter(x => x.sels.includes(sel)).at(-1).body.match(/var\(--hlc\) (\d+)%/)[1] / 100;
  const tint = pct(".canvas-root .ln.diff-ln.hl .no-b"), wash = pct(".canvas-root .ln.hl");
  const palette = JSON.parse(readFileSync(join(ROOT, "core/lib/render.mjs"), "utf8").match(/const PALETTE = (\[\[.*?\]\]);/)[1]);
  for (const [name, [v, again], pick] of [["light", themes.light, 0], ["dark", themes.dark, 1]]) {
    const base = hex(v["code-bg"]), add = over(rgba(v["added-bg"]).slice(0, 3), rgba(v["added-bg"])[3], base), del = over(rgba(v["removed-bg"]).slice(0, 3), rgba(v["removed-bg"])[3], base);
    const authors = [...palette.map(p => p[pick]), v.explain, v.code, v.pin].map(hex);
    for (const col of ["no-b", "no-h"]) {
      const plain = colorOf(`.canvas-root .ln.diff-ln .${col}::before`), focus = colorOf(`.canvas-root .ln.diff-ln.hl .${col}::before`);
      for (const k of [plain, focus]) assert.equal(again[k] ?? v[k], v[k], `${name}: --${k} is the same in both ${name} blocks`);
      const cases = [["plain", plain, base], ["added", plain, add], ["removed", plain, del]];
      for (const a of authors) cases.push(["focused context", focus, over(a, tint, over(a, wash, base))], ["focused added", focus, over(a, tint, add)], ["focused removed", focus, over(a, tint, del)]);
      for (const [row, k, bg] of cases) {
        const r = ratio(hex(v[k]), bg);
        assert.ok(r >= 4.5, `${name} .${col} on a ${row} row (--${k} ${v[k]}): ${r.toFixed(2)} < 4.5`);
      }
    }
  }
});
