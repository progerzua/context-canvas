// Node tests for core/lib/highlight-node.mjs (prismjs@1.30.0 full 297-component catalog + extras).
// Covers catalog parity vs components.json, zero browser plugins/DOM access, esbuild bundling with
// 0 non-node: imports, js-extras (TSX), css-extras (hex), lang resolution, >4096 line cap, error
// fallback, XSS safety, and deterministic fuzz roundtrip across every non-empty Prism language.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import Prism from "../lib/prism-catalog.generated.mjs";
import {
  DEFAULT_MAX_LINE_LENGTH,
  PRISM_ALIASES,
  PRISM_COMPONENTS,
  PRISM_VERSION,
  TOKEN_CLASS_SET,
  compactTokenLine,
  renderTokenLineHtml,
  resolveHighlightLang,
  tokenizeCode,
} from "../lib/highlight-node.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const req = createRequire(import.meta.url);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("generated catalog matches installed prismjs/components.json in exact dependency order, with no browser plugins or DOM", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "node_modules/prismjs/package.json"), "utf8"));
  const components = JSON.parse(readFileSync(join(ROOT, "node_modules/prismjs/components.json"), "utf8"));
  const getLoader = req("prismjs/dependencies.js");
  const allIds = Object.keys(components.languages).filter(id => id !== "meta");
  const expectedOrder = getLoader(components, allIds).getIds();

  assert.equal(PRISM_VERSION, pkg.version);
  assert.equal(PRISM_COMPONENTS.length, 297);
  assert.deepEqual([...PRISM_COMPONENTS], expectedOrder);
  assert.equal(Prism.manual, true);
  assert.deepEqual(Object.keys(Prism.plugins || {}), []);
  assert.equal(typeof globalThis.window, "undefined");
  assert.equal(typeof globalThis.document, "undefined");

  // Verify every alias from components.json is registered.
  for (const id of expectedOrder) {
    const raw = components.languages[id]?.alias;
    if (!raw) continue;
    for (const a of Array.isArray(raw) ? raw : [raw]) {
      assert.equal(PRISM_ALIASES[String(a).toLowerCase()], id, `alias ${a} -> ${id}`);
    }
  }
});

test("highlight-node bundles via esbuild as self-contained Node ESM with zero non-node: imports", async () => {
  const result = await build({
    absWorkingDir: ROOT,
    entryPoints: ["core/lib/highlight-node.mjs"],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    write: false,
    metafile: true,
  });
  for (const out of Object.values(result.metafile.outputs)) {
    for (const dep of out.imports) {
      assert.ok(dep.path.startsWith("node:"), `unexpected non-node import: ${dep.path}`);
    }
  }
  assert.ok(result.outputFiles[0].contents.byteLength > 0);
});

test("js-extras on TSX: comparison < 1000 does not corrupt following JSX tag, aria-busy and Badge are recognized", () => {
  const tsx = [
    "export function List<T extends string>({ items, ready }: Props<T>) {",
    "  const ok = items.length < 1000;",
    "  return (",
    '    <ul className="list" aria-busy={!ready}>',
    "      {items.map((item) => (",
    "        <Badge<string> text={renderLabel(item)} />",
    "      ))}",
    "    </ul>",
    "  );",
    "}",
  ];
  const rows = tokenizeCode(tsx, "tsx");
  assert.equal(rows.length, tsx.length);
  for (let i = 0; i < tsx.length; i++) {
    assert.equal(rows[i].map(([, t]) => t).join(""), tsx[i], `line ${i} roundtrip`);
  }
  // Line 3: <ul className="list" aria-busy={!ready}>
  const line3 = rows[3];
  assert.ok(line3.some(([c, t]) => c === "tag" && t.includes("ul")), JSON.stringify(line3));
  assert.ok(line3.some(([c, t]) => c === "attr" && t === "aria-busy"), JSON.stringify(line3));
  assert.ok(line3.some(([c, t]) => c === "str" && t.includes("list")), JSON.stringify(line3));
  // JS expression inside aria-busy={!ready} must NOT inherit "tag" class.
  assert.ok(!line3.some(([c, t]) => c === "tag" && t.includes("ready")), JSON.stringify(line3));
  // Line 5: <Badge<string> text={renderLabel(item)} />
  const line5 = rows[5];
  assert.ok(line5.some(([c, t]) => c === "cls" && t === "Badge"), JSON.stringify(line5));
  assert.ok(line5.some(([c, t]) => c === "bi" && t === "string"), JSON.stringify(line5));
  assert.ok(line5.some(([c, t]) => c === "fn" && t === "renderLabel"), JSON.stringify(line5));
});

test("css-extras on CSS: recognizes hex colors (#fbfbf9, #0550ae), custom properties, selectors, and at-rules", () => {
  const css = [
    ":root { --code-bg: #fbfbf9; color: #0550ae; }",
    "@media (max-width: 600px) { .diff-row > .code:hover { font-size: 12.5px; } }",
  ];
  const rows = tokenizeCode(css, "css");
  assert.equal(rows[0].map(([, t]) => t).join(""), css[0]);
  assert.ok(rows[0].some(([c, t]) => c === "var" && t === "--code-bg"), JSON.stringify(rows[0]));
  assert.ok(rows[0].some(([c, t]) => c === "num" && t === "#fbfbf9"), JSON.stringify(rows[0]));
  assert.ok(rows[0].some(([c, t]) => c === "num" && t === "#0550ae"), JSON.stringify(rows[0]));
  assert.ok(rows[0].some(([c, t]) => c === "attr" && t === "color"), JSON.stringify(rows[0]));
  assert.ok(rows[1].some(([c, t]) => c === "kw" && t === "@media"), JSON.stringify(rows[1]));
  assert.ok(rows[1].some(([c, t]) => c === "tag" && t.includes(".diff-row")), JSON.stringify(rows[1]));
});

test("language resolution priority: explicit lang > path/aliases > plain text; text variant defaults plain", () => {
  assert.equal(resolveHighlightLang("py", "notes.txt", "text"), "python");
  assert.equal(resolveHighlightLang("tsx", "a.py"), "tsx");
  assert.equal(resolveHighlightLang("sh"), "bash");
  assert.equal(resolveHighlightLang("yml"), "yaml");
  assert.equal(resolveHighlightLang("rs"), "rust");
  assert.equal(resolveHighlightLang("plain", "a.py"), "text");
  assert.equal(resolveHighlightLang("unknown-lang-xyz", "a.py"), "text");
  // Without explicit lang: text variant stays plain even with a code-like path.
  assert.equal(resolveHighlightLang("", "app.py", "text"), "text");
  // Without explicit lang on code: infer from path basename or extension.
  assert.equal(resolveHighlightLang("", "src/index.tsx"), "tsx");
  assert.equal(resolveHighlightLang("", "src/server.mjs"), "javascript");
  assert.equal(resolveHighlightLang("", "deploy/Dockerfile"), "docker");
  assert.equal(resolveHighlightLang("", "Makefile"), "makefile");
  assert.equal(resolveHighlightLang("", "CMakeLists.txt"), "cmake");
  assert.equal(resolveHighlightLang("", "infra/main.tf"), "hcl");
  assert.equal(resolveHighlightLang("", "README.md"), "markdown");
  assert.equal(resolveHighlightLang("", "notes.txt"), "text");
  assert.equal(resolveHighlightLang("", "no-extension-file"), "text");
  // Plain text emits zero styled classes.
  const plain = tokenizeCode(["const x = 1;", "def f(): pass"], "", { path: "app.py", variant: "text" });
  assert.deepEqual(plain, [[["", "const x = 1;"]], [["", "def f(): pass"]]]);
});

test("XSS safety and closed class allowlist: raw HTML is escaped and unallowlisted classes are dropped", () => {
  const xss = '<script>alert("</script><img src=x onerror=alert(1)>")</script>';
  const rows = tokenizeCode([xss], "html");
  assert.equal(rows[0].map(([, t]) => t).join(""), xss);
  for (const [cls] of rows[0]) assert.ok(TOKEN_CLASS_SET.has(cls), `disallowed class: ${cls}`);
  const html = renderTokenLineHtml(compactTokenLine(rows[0]));
  assert.ok(!/<script\b/i.test(html), html);
  assert.ok(!/<img\b/i.test(html), html);
  assert.ok(html.includes("&lt;script&gt;"));

  // Untrusted class name in compact wire form is never emitted into HTML attributes.
  const hostile = [['kw" onclick="alert(1)', "boom"], ["kw", "ok"]];
  assert.equal(renderTokenLineHtml(hostile), 'boom<span class="t-kw">ok</span>');
});

test("overlong lines (>4096) and tokenizer failures fall back to plain text without breaking build or losing bytes", () => {
  assert.equal(DEFAULT_MAX_LINE_LENGTH, 4096);
  const pathologicalMd = "`a ".repeat(17000); // 51,000 chars — ReDoS trigger for unguarded prism-markdown
  const lines = ["# Heading", pathologicalMd, "Inline `code` here"];
  const t0 = performance.now();
  const rows = tokenizeCode(lines, "markdown");
  const dt = performance.now() - t0;

  assert.ok(dt < 200, `markdown overlong line took too long: ${dt.toFixed(1)} ms`);
  assert.equal(rows.length, 3);
  for (let i = 0; i < lines.length; i++) {
    assert.equal(rows[i].map(([, t]) => t).join(""), lines[i], `line ${i} roundtrip`);
  }
  assert.ok(rows[0].some(([c]) => c === "h"), "heading before overlong line still highlighted");
  assert.deepEqual(rows[1], [["", pathologicalMd]], "overlong line falls back to plain");
  assert.ok(rows[2].some(([c]) => c === "tick"), "code after overlong line still highlighted");

  // Forced tokenizer exception → plain fallback, 0 lost bytes.
  const crashed = tokenizeCode(["const a = 1;", "", "return a;\r"], "js", {
    _tokenizeImpl() { throw new Error("simulated tokenizer crash"); },
  });
  assert.deepEqual(crashed, [[["", "const a = 1;"]], [], [["", "return a;\r"]]]);

  // Corrupt tokenizer output losing characters → byte-for-byte safety fallback restores original text.
  const corrupted = tokenizeCode(["const a = 1;", "const b = 2;"], "js", {
    _tokenizeImpl() { return ["const a = 1;\nconst b"]; },
  });
  assert.deepEqual(corrupted, [[["", "const a = 1;"]], [["", "const b = 2;"]]]);
});

test("deterministic fuzz roundtrip across every non-empty Prism grammar in the 297-component catalog", () => {
  const grammars = PRISM_COMPONENTS.filter(id => Prism.languages[id] && typeof Prism.languages[id] === "object");
  assert.ok(grammars.length >= 290, `expected >= 290 non-empty grammars, got ${grammars.length}`);

  const alphabet = [
    '"', "'", "`", "\\", "/", "*", "#", "<", ">", "$", "{", "}", "[", "]", "(", ")", ":", ";", "=", "@",
    "-", "+", "&", "|", "!", " ", "\t", "a", "A", "x", "0", "1", "def", "return", "const", "class", "<!--", "-->", "/*", "*/", "й",
  ];
  const rand = mulberry32(0x51d42026);
  const makeSample = () => {
    const lineCount = 1 + Math.floor(rand() * 5);
    const lines = [];
    for (let l = 0; l < lineCount; l++) {
      if (rand() < 0.15) { lines.push(""); continue; }
      const len = 1 + Math.floor(rand() * 24);
      let s = "";
      for (let k = 0; k < len; k++) s += alphabet[Math.floor(rand() * alphabet.length)];
      if (rand() < 0.2) s += "\r"; // preserve literal CR / CRLF
      lines.push(s);
    }
    return lines;
  };

  // Fixed adversarial corpus + 6 randomized inputs per grammar (~1,750+ multi-line inputs across all 290+ languages).
  const fixed = [
    ['const s = "a\\"b"; // c', "", "x = 'unclosed", "a\tb\r"],
    ["/* open", "  middle `tick` <tag a=1>", "*/ end"],
  ];

  for (const lang of grammars) {
    for (const lines of fixed) {
      const out = tokenizeCode(lines, lang);
      assert.equal(out.length, lines.length, `${lang}: fixed line count`);
      for (let i = 0; i < lines.length; i++) {
        assert.equal(out[i].map(([, t]) => t).join(""), lines[i], `${lang}: fixed roundtrip line ${i}`);
        for (const [cls] of out[i]) assert.ok(TOKEN_CLASS_SET.has(cls), `${lang}: bad class ${cls}`);
      }
    }
    for (let trial = 0; trial < 6; trial++) {
      const lines = makeSample();
      const out = tokenizeCode(lines, lang);
      assert.equal(out.length, lines.length, `${lang}#${trial}: line count`);
      for (let i = 0; i < lines.length; i++) {
        assert.equal(out[i].map(([, t]) => t).join(""), lines[i], `${lang}#${trial}: roundtrip line ${i}`);
        for (const [cls] of out[i]) assert.ok(TOKEN_CLASS_SET.has(cls), `${lang}#${trial}: bad class ${cls}`);
      }
    }
  }
});
