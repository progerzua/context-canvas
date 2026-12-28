// The focus of a Diff row (core/frontend/styles.css): a row an arrow points at keeps its green or red, and the focus
// is shown apart from it (an author bar and a tint on the line numbers), readable in both themes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const css = readFileSync(join(ROOT, "core/frontend/styles.css"), "utf8");
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ sel: sel.replace(/\/\*[\s\S]*?\*\//g, "").trim(), body }));
const ruleFor = selector => rules.filter(r => r.sel.split(",").map(s => s.trim()).includes(selector));
const decl = (body, prop) => body.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`))?.[1].trim();

test("a focused added or removed row keeps its change fill: no wash over it, an author bar beside the change bar", () => {
  const [focus] = ruleFor(".canvas-root .ln.diff-ln.hl");
  assert.ok(focus, "a rule for a focused Diff row");
  const shadow = decl(focus.body, "box-shadow");
  assert.match(shadow, /^inset 7px 0 0 var\(--hlc\)$/, "only an author bar 7px wide, its first 3px under the change bar");
  assert.doesNotMatch(shadow, /9999px/, "no wash over the green or red");
  assert.equal(decl(focus.body, "background"), undefined, "the change fill is not replaced");
  // The change bar (::before, 3px) still sits on top of the author bar, so both show.
  for (const ch of ["add", "del"]) {
    const [bar] = ruleFor(`.canvas-root .ln.${ch}::before`);
    assert.equal(decl(bar.body, "width"), "3px");
    assert.ok(rules.every(r => !r.sel.includes(`.hl.${ch}`) || !/9999px/.test(r.body)), `no wash rule for a focused ${ch} row`);
  }
});

test("a focused context row of a Diff keeps the wash code rows have, plus the bar; code and text rows are as before", () => {
  const [ctx] = ruleFor(".canvas-root .ln.diff-ln.hl.ctx");
  assert.match(decl(ctx.body, "box-shadow"), /^inset 7px 0 0 var\(--hlc\), inset 0 0 0 9999px color-mix\(in srgb, var\(--hlc\) 15%, transparent\)$/);
  const [code] = ruleFor(".canvas-root .ln.hl");
  assert.equal(decl(code.body, "box-shadow"), "inset 0 0 0 9999px color-mix(in srgb, var(--hlc) 15%, transparent)");
});

test("the line numbers of a focused Diff row carry the author tint", () => {
  const [nums] = rules.filter(r => r.sel.includes(".ln.diff-ln.hl .no-b") && r.sel.includes(".ln.diff-ln.hl .no-h"));
  assert.ok(nums);
  assert.match(decl(nums.body, "background"), /color-mix\(in srgb, var\(--hlc\) \d+%, transparent\)/);
});

test("WCAG 1.4.11: every author colour stands >= 3:1 against the added and removed backgrounds in both themes", () => {
  const vars = block => Object.fromEntries([...block.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map(([, k, v]) => [k, v.trim()]));
  const light = vars(css.match(/:root\s*\{([^}]+)\}/)[1]);
  const dark = vars(css.match(/:root\[data-theme="dark"\][^{]*\{([^}]+)\}/)[1]);
  const hex = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const rgba = s => { const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([.\d]+))?\)/); return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]]; };
  const over = (fg, bg) => [0, 1, 2].map(i => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
  const lum = c => { const f = x => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  // The palette the page gives authors without a colour of their own (core/lib/render.mjs), and the fixed kinds.
  const src = readFileSync(join(ROOT, "core/lib/render.mjs"), "utf8");
  const palette = JSON.parse(src.match(/const PALETTE = (\[\[.*?\]\]);/)[1]);
  assert.ok(palette.length >= 8);
  for (const [name, v, pick] of [["light", light, 0], ["dark", dark, 1]]) {
    const base = hex(v["code-bg"]);
    const authors = [...palette.map(p => p[pick]), v.explain, v.code, v.pin];
    for (const bgName of ["added-bg", "removed-bg"]) {
      const bg = over(rgba(v[bgName]), base);
      for (const c of authors) assert.ok(ratio(hex(c), bg) >= 3, `${name}: ${c} on ${bgName}: ${ratio(hex(c), bg).toFixed(2)} < 3`);
    }
  }
});
