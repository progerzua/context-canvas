// Which language a block is coloured in (core/lib/render.mjs effectiveLang, with the mark from describe.mjs):
// an explicit "text" on code or Diff stays plain; a missing lang is guessed from the path; a Text block stays plain
// unless a language is asked for; any other explicit language is used as given. Neither model.json nor the page data
// gets a field for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReview } from "../lib/build.mjs";
import { FORMAT_1_1 } from "../lib/describe.mjs";

const JS = "const x = 1;\n", TS = "let n: number = 1;\n";
const code = (id, path, content, lang) => ({ id, kind: "code", path, content, lines: "all", ...(lang !== undefined ? { lang } : {}) });
const diff = (id, path, lang) => ({ id, kind: "diff", ...(lang !== undefined ? { lang } : {}),
  base: { path }, head: { path },
  hunks: [{ baseStart: 1, baseLines: 1, headStart: 1, headLines: 1, rows: [{ base: 1, head: null, text: "let n: number = 1;" }, { base: null, head: 1, text: "let n: number = 2;" }] }] });
const build = blocks => {
  const r = buildReview({ format: FORMAT_1_1, id: "langs", blocks }, { baseDir: process.cwd() });
  assert.deepEqual(r.errors, []);
  return r;
};
const lineClasses = b => (b.hunks ? b.hunks.flatMap(h => h.rows) : b.segments.flatMap(s => s.lines))
  .flatMap(l => (l.tokens ?? []).map(([c]) => c)).filter(Boolean);

test("code: an explicit text is plain, a missing lang is guessed from the path, an explicit language wins over the path", () => {
  const r = build([
    code("C1", "a.js", JS, "text"),
    code("C2", "a.js", JS),
    code("C3", "notes.txt", "def f():\n    return 1\n", "python"),
    code("C4", "a.py", "def f():\n    return 1\n"),
    code("C5", "a.py", "def f():\n    return 1\n", "text"),
  ]);
  const [c1, c2, c3, c4, c5] = r.data.blocks;
  assert.deepEqual(lineClasses(c1), [], ".js with lang text: plain");
  assert.ok(lineClasses(c2).includes("kw"), ".js without lang: JavaScript");
  assert.ok(lineClasses(c3).includes("kw"), ".txt with lang python: Python");
  assert.ok(lineClasses(c4).includes("kw"), ".py without lang: Python");
  assert.deepEqual(lineClasses(c5), [], ".py with lang text: plain");
});

test("Diff: a .ts pair without lang is TypeScript, with lang text it is plain", () => {
  const r = build([diff("D1", "src/n.ts"), diff("D2", "src/n.ts", "text")]);
  const [d1, d2] = r.data.blocks;
  assert.ok(lineClasses(d1).includes("kw") && lineClasses(d1).includes("bi"), "TypeScript: let and number");
  assert.deepEqual(lineClasses(d2), []);
});

test("a Text block stays plain whatever its path says, and is coloured when a language is asked for", () => {
  const r = build([
    { id: "T1", kind: "text", path: "a.js", content: JS, lines: "all" },
    { id: "T2", kind: "text", content: JS, lines: "all", lang: "javascript" },
  ]);
  const [t1, t2] = r.data.blocks;
  assert.deepEqual(lineClasses(t1), []);
  assert.ok(lineClasses(t2).includes("kw"));
});

test("no new field: the model and the page data of an explicit text read as a guessed one does", () => {
  const r = build([code("C1", "a.js", JS, "text"), code("C2", "a.js", JS)]);
  const [m1, m2] = r.model.blocks;
  assert.deepEqual(Object.keys(m1).sort(), Object.keys(m2).sort());
  assert.equal(m1.lang, "text");
  assert.equal(m2.lang, "text");
  assert.equal(JSON.stringify(m1).includes("plain"), false);
  const [p1, p2] = r.data.blocks;
  assert.deepEqual(Object.keys(p1).sort(), Object.keys(p2).sort());
  assert.equal(p1.lang, p2.lang);
});
