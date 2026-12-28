// Build-time syntax tokenization in Node using prismjs@1.30.0 (full 297-component catalog + extras).
// Produces structured data tokens only — never accepts or passes through library HTML.
// Source text is the source of truth: join(tokens) === line byte-for-byte for every input.
import { basename, extname } from "node:path";
import { TOKEN_CLASSES, tokensFit } from "../state/dist/diff.js";
import Prism, { PRISM_ALIASES, PRISM_COMPONENTS, PRISM_VERSION } from "./prism-catalog.generated.mjs";

export { PRISM_ALIASES, PRISM_COMPONENTS, PRISM_VERSION, TOKEN_CLASSES, tokensFit };

export const TOKEN_CLASS_SET = new Set(TOKEN_CLASSES);

/** Lines longer than this fall back to plain text without running Prism (ReDoS guard). */
export const DEFAULT_MAX_LINE_LENGTH = 4096;

const PLAIN_NAMES = new Set(["", "text", "plain", "plaintext", "txt", "none", "raw"]);

// Additional common aliases not already in Prism's components.json alias map.
const EXTRA_ALIASES = Object.freeze({
  cjs: "javascript",
  mjs: "javascript",
  cts: "typescript",
  mts: "typescript",
  zsh: "bash",
  ksh: "bash",
  ash: "bash",
  env: "bash",
  dotenv: "bash",
  htm: "markup",
  xhtml: "markup",
  vue: "markup",
  svelte: "markup",
  astro: "markup",
  jsonl: "json",
  jsonc: "json",
  geojson: "json",
  cfg: "ini",
  conf: "ini",
  mdx: "markdown",
  rs: "rust",
  h: "c",
  hh: "cpp",
  hpp: "cpp",
  hxx: "cpp",
  cc: "cpp",
  cxx: "cpp",
  cs: "csharp",
  fs: "fsharp",
  kt: "kotlin",
  kts: "kotlin",
  tf: "hcl",
  tfvars: "hcl",
  proto: "protobuf",
  gql: "graphql",
  ps1: "powershell",
  psm1: "powershell",
  bat: "batch",
  cmd: "batch",
  ex: "elixir",
  exs: "elixir",
  erl: "erlang",
  hrl: "erlang",
  pl: "perl",
  pm: "perl",
  sol: "solidity",
  wat: "wasm",
  pyi: "python",
  pyw: "python",
  gradle: "groovy",
  dockerfile: "docker",
  makefile: "makefile",
  gnumakefile: "makefile",
  cmakelists: "cmake",
  gemfile: "ruby",
  rakefile: "ruby",
  vagrantfile: "ruby",
  podfile: "ruby",
  justfile: "makefile",
});

// Basenames (lowercase) without a distinctive extension.
const BASENAME_LANG = Object.freeze({
  dockerfile: "docker",
  "containerfile": "docker",
  makefile: "makefile",
  gnumakefile: "makefile",
  "cmakelists.txt": "cmake",
  gemfile: "ruby",
  rakefile: "ruby",
  vagrantfile: "ruby",
  podfile: "ruby",
  ".bashrc": "bash",
  ".bash_profile": "bash",
  ".zshrc": "bash",
  ".zprofile": "bash",
  ".profile": "bash",
  ".env": "bash",
  ".gitignore": "ignore",
  ".dockerignore": "ignore",
  ".npmignore": "ignore",
  ".editorconfig": "editorconfig",
});

// File extensions (lowercase, leading dot) → Prism language ID or alias.
const EXT_LANG = Object.freeze({
  ".py": "python", ".pyi": "python", ".pyw": "python",
  ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript",
  ".ts": "typescript", ".mts": "typescript", ".cts": "typescript",
  ".jsx": "jsx", ".tsx": "tsx",
  ".sh": "bash", ".bash": "bash", ".zsh": "bash", ".ksh": "bash", ".fish": "bash",
  ".ps1": "powershell", ".psm1": "powershell",
  ".bat": "batch", ".cmd": "batch",
  ".json": "json", ".jsonc": "json", ".json5": "json5", ".jsonl": "json",
  ".yml": "yaml", ".yaml": "yaml",
  ".toml": "toml", ".ini": "ini", ".cfg": "ini", ".conf": "ini", ".properties": "properties",
  ".html": "markup", ".htm": "markup", ".xml": "markup", ".svg": "markup", ".xhtml": "markup",
  ".vue": "markup", ".svelte": "markup", ".astro": "markup",
  ".css": "css", ".scss": "scss", ".sass": "sass", ".less": "less", ".styl": "stylus",
  ".md": "markdown", ".markdown": "markdown", ".mdx": "markdown",
  ".go": "go", ".rs": "rust",
  ".c": "c", ".h": "c", ".cc": "cpp", ".cpp": "cpp", ".cxx": "cpp", ".hpp": "cpp", ".hh": "cpp", ".hxx": "cpp",
  ".cs": "csharp", ".fs": "fsharp", ".java": "java", ".kt": "kotlin", ".kts": "kotlin", ".scala": "scala",
  ".swift": "swift", ".m": "objectivec", ".mm": "objectivec",
  ".rb": "ruby", ".php": "php", ".pl": "perl", ".pm": "perl", ".lua": "lua",
  ".r": "r", ".sql": "sql", ".graphql": "graphql", ".gql": "graphql", ".proto": "protobuf",
  ".tf": "hcl", ".tfvars": "hcl", ".hcl": "hcl",
  ".clj": "clojure", ".cljs": "clojure", ".cljc": "clojure", ".edn": "clojure",
  ".ex": "elixir", ".exs": "elixir", ".erl": "erlang", ".hrl": "erlang",
  ".hs": "haskell", ".lhs": "haskell", ".ml": "ocaml", ".mli": "ocaml",
  ".zig": "zig", ".nim": "nim", ".dart": "dart", ".groovy": "groovy", ".gradle": "groovy",
  ".diff": "diff", ".patch": "diff",
  ".tex": "latex", ".latex": "latex", ".bib": "latex",
  ".cmake": "cmake", ".mk": "makefile", ".vim": "vim", ".nix": "nix",
  ".sol": "solidity", ".prisma": "prisma", ".wgsl": "wgsl", ".glsl": "glsl", ".hlsl": "hlsl",
  ".wat": "wasm", ".wasm": "wasm", ".csv": "csv", ".tsv": "csv",
  ".dockerfile": "docker", ".nginx": "nginx", ".htaccess": "apacheconf",
  ".txt": "text", ".text": "text", ".log": "log",
});

function lookupPrismId(raw) {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  if (PLAIN_NAMES.has(key)) return "text";
  const mapped = EXTRA_ALIASES[key] || PRISM_ALIASES[key] || key;
  const grammar = Prism.languages[mapped];
  return grammar && typeof grammar === "object" ? mapped : null;
}

/**
 * Resolve a Prism grammar ID (or "text" for plain text).
 * Priority: explicit `lang` → `path` basename/extension + known aliases → "text".
 * A `variant === "text"` block defaults to plain unless an explicit `lang` overrides it.
 * Unknown explicit `lang` falls back to "text" without error and without mis-guessing from `path`.
 */
export function resolveHighlightLang(lang, filePath = "", variant = "") {
  if (typeof lang === "string" && lang.trim()) {
    return lookupPrismId(lang) || "text";
  }
  if (variant === "text") return "text";
  if (typeof filePath === "string" && filePath.trim()) {
    const base = basename(filePath.trim()).toLowerCase();
    const byBase = BASENAME_LANG[base];
    if (byBase) return lookupPrismId(byBase) || "text";
    if (base.startsWith("dockerfile.")) return lookupPrismId("docker") || "text";
    const ext = extname(base).toLowerCase();
    if (ext && EXT_LANG[ext]) return lookupPrismId(EXT_LANG[ext]) || "text";
    // Also allow extension directly matching a Prism language id/alias (e.g. .ada, .awk, .cobol, .zig).
    if (ext.length > 1) return lookupPrismId(ext.slice(1)) || "text";
  }
  return "text";
}

// Container token types whose children should NOT inherit the outer token's semantic class
// (e.g., JS expressions inside JSX tags or `${...}` inside template strings).
const SCOPE_RESET_TYPES = new Set(["script", "interpolation", "template-expression", "embedded"]);

// Map Prism token types / aliases to our closed 14-class allowlist.
// Checked on `token.type` first, then `token.alias`, so specific types (title, key, hexcode,
// code-snippet) win over broad Prism aliases (important, atrule, keyword).
const PRISM_TYPE_MAP = Object.freeze({
  // Keywords, modifiers, directives, booleans, null
  keyword: "kw",
  boolean: "kw",
  null: "kw",
  nil: "kw",
  atrule: "kw",
  rule: "kw",
  important: "kw",
  directive: "kw",
  "directive-hash": "kw",
  "control-flow": "kw",
  module: "kw",
  // Strings, chars, regex, attr values, URLs
  string: "str",
  char: "str",
  regex: "str",
  "regex-source": "str",
  "regex-delimiter": "str",
  "regex-flags": "str",
  "template-string": "str",
  "attr-value": "str",
  url: "str",
  symbol: "str",
  inserted: "str",
  "triple-quoted-string": "str",
  "string-property": "str",
  // Comments & deletions
  comment: "com",
  prolog: "com",
  cdata: "com",
  deleted: "com",
  "doc-comment": "com",
  // Numbers, hex colors, units, constants
  number: "num",
  hexcode: "num",
  color: "num",
  unit: "num",
  constant: "num",
  // Functions & methods
  function: "fn",
  "function-variable": "fn",
  method: "fn",
  "method-variable": "fn",
  // Classes, types, namespaces
  "class-name": "cls",
  "maybe-class-name": "cls",
  "type-definition": "cls",
  namespace: "cls",
  "generic-function": "cls",
  // Built-ins
  builtin: "bi",
  "known-class-name": "bi",
  dom: "bi",
  // Self / this / super
  self: "self",
  this: "self",
  super: "self",
  // Decorators, annotations, shebangs, doctype, anchors
  decorator: "dec",
  annotation: "dec",
  shebang: "dec",
  doctype: "dec",
  "doctype-tag": "dec",
  anchor: "dec",
  // Markdown headings
  title: "h",
  heading: "h",
  // Markdown code spans / fenced blocks
  "code-snippet": "tick",
  "inline-code": "tick",
  "code-block": "tick",
  code: "tick",
  // HTML/JSX tags & CSS selectors
  tag: "tag",
  selector: "tag",
  // Attributes, CSS properties, JSON/YAML keys
  "attr-name": "attr",
  property: "attr",
  key: "attr",
  // Variables & interpolation punctuation
  variable: "var",
  environment: "var",
  parameter: "var",
  "interpolation-punctuation": "var",
  "template-punctuation": "str",
});

function lookupClass(name) {
  if (typeof name !== "string") return null;
  const mapped = PRISM_TYPE_MAP[name];
  return mapped && TOKEN_CLASS_SET.has(mapped) ? mapped : null;
}

function resolveTokenClass(token, inherited) {
  if (SCOPE_RESET_TYPES.has(token.type)) return "";
  if (token.type === "atrule" && Array.isArray(token.content)) return "";
  const direct = lookupClass(token.type);
  if (direct) return direct;
  if (token.alias) {
    if (Array.isArray(token.alias)) {
      for (const a of token.alias) {
        const c = lookupClass(a);
        if (c) return c;
      }
    } else {
      const c = lookupClass(token.alias);
      if (c) return c;
    }
  }
  return inherited;
}

function flattenPrismTokens(stream, inherited, out) {
  if (typeof stream === "string") {
    if (stream.length) out.push([inherited, stream]);
    return;
  }
  if (Array.isArray(stream)) {
    for (let i = 0; i < stream.length; i++) flattenPrismTokens(stream[i], inherited, out);
    return;
  }
  if (stream && typeof stream === "object" && "content" in stream) {
    const cls = resolveTokenClass(stream, inherited);
    flattenPrismTokens(stream.content, cls, out);
  }
}

function splitFlatTokensByLine(flat, expectedLines) {
  const lines = Array.from({ length: expectedLines }, () => []);
  let row = 0;
  const push = (cls, text) => {
    if (!text.length || row >= expectedLines) return;
    const safeCls = TOKEN_CLASS_SET.has(cls) ? cls : "";
    const cur = lines[row];
    if (cur.length && cur[cur.length - 1][0] === safeCls) {
      cur[cur.length - 1] = [safeCls, cur[cur.length - 1][1] + text];
    } else {
      cur.push([safeCls, text]);
    }
  };
  for (let i = 0; i < flat.length; i++) {
    const [cls, text] = flat[i];
    if (!text.includes("\n")) {
      push(cls, text);
      continue;
    }
    const parts = text.split("\n");
    for (let j = 0; j < parts.length; j++) {
      if (j > 0) row++;
      if (parts[j].length) push(cls, parts[j]);
    }
  }
  return lines;
}

function plainLine(line) {
  return line.length ? [["", line]] : [];
}

function tokenizeChunk(chunkLines, grammar, tokenizeFn) {
  const chunkText = chunkLines.join("\n");
  try {
    const raw = tokenizeFn(chunkText, grammar);
    const flat = [];
    flattenPrismTokens(raw, "", flat);
    const byLine = splitFlatTokensByLine(flat, chunkLines.length);
    // Hard byte-for-byte safety check: source text is always the truth.
    for (let i = 0; i < chunkLines.length; i++) {
      const joined = byLine[i].map(([, t]) => t).join("");
      if (joined !== chunkLines[i]) return chunkLines.map(plainLine);
    }
    return byLine;
  } catch {
    return chunkLines.map(plainLine);
  }
}

/**
 * Tokenize source lines (string or string[]) with Prism in Node.
 * Returns one TokenLine (`Array<[TokenClass, string]>`) per input line.
 * Invariant: `out[i].map(([, t]) => t).join("") === lines[i]` byte-for-byte (including `\r`).
 * Lines longer than `maxLineLength` (default 4096) degrade to plain text without failing the build.
 */
export function tokenizeCode(src, lang = "", opts = {}) {
  const lines = Array.isArray(src) ? src.map(String) : String(src).split("\n");
  if (!lines.length) return [];

  const maxLineLength = Number.isInteger(opts.maxLineLength) && opts.maxLineLength >= 0
    ? opts.maxLineLength
    : DEFAULT_MAX_LINE_LENGTH;
  const resolved = resolveHighlightLang(lang, opts.path || "", opts.variant || "");
  const grammar = resolved !== "text" ? Prism.languages[resolved] : null;
  if (!grammar || typeof grammar !== "object") {
    return lines.map(plainLine);
  }

  const tokenizeFn = typeof opts._tokenizeImpl === "function" ? opts._tokenizeImpl : Prism.tokenize.bind(Prism);
  const out = new Array(lines.length);
  let runStart = 0;

  const flushRun = end => {
    if (runStart >= end) return;
    const tokenized = tokenizeChunk(lines.slice(runStart, end), grammar, tokenizeFn);
    for (let k = 0; k < tokenized.length; k++) out[runStart + k] = tokenized[k];
  };

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].length > maxLineLength) {
      flushRun(i);
      out[i] = plainLine(lines[i]);
      runStart = i + 1;
    }
  }
  flushRun(lines.length);
  return out;
}

/** Compact JSON-friendly wire form for a TokenLine: plain line → string; styled → Array<string | [cls, text]>. */
export function compactTokenLine(line) {
  if (!line.length) return "";
  if (line.length === 1 && line[0][0] === "") return line[0][1];
  return line.map(([cls, text]) => (cls && TOKEN_CLASS_SET.has(cls) ? [cls, text] : text));
}

/** Escape raw text for HTML (never trusts library HTML). */
export function escHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Render a TokenLine (or CompactTokenLine) to safe escaped HTML spans using only allowlisted classes. */
export function renderTokenLineHtml(line) {
  if (typeof line === "string") return escHtml(line);
  let html = "";
  for (let i = 0; i < line.length; i++) {
    const item = line[i];
    if (typeof item === "string") {
      html += escHtml(item);
    } else if (Array.isArray(item) && item.length === 2) {
      const [cls, text] = item;
      const safeText = escHtml(text);
      html += cls && TOKEN_CLASS_SET.has(cls) ? `<span class="t-${cls}">${safeText}</span>` : safeText;
    }
  }
  return html;
}

function styledOrUndefined(tokens, text) {
  if (!tokens || !tokens.length) return undefined;
  let hasStyle = false;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i][0] !== "") { hasStyle = true; break; }
  }
  if (!hasStyle) return undefined;
  return tokensFit(tokens, text) ? tokens : undefined;
}

/**
 * Tokenize the lines of one Code/Text segment. Returns new line objects with optional `tokens`
 * (omitted when plain, empty, unknown language, overlong, or tokenizer failure).
 */
export function tokenizeCodeSegment(lines, lang = "", opts = {}) {
  const tokenized = tokenizeCode(lines.map(l => l.text), lang, opts);
  return lines.map((l, i) => {
    const tokens = styledOrUndefined(tokenized[i], l.text);
    return tokens ? { ...l, tokens } : { ...l };
  });
}

/**
 * Tokenize one normalized Diff hunk: each side (base, head) is tokenized separately across the whole
 * hunk, with state reset between hunks. Context rows always take head tokens; base only colours removed rows.
 * Source text (including literal `\r` of CRLF) is preserved verbatim.
 */
export function tokenizeDiffHunk(hunk, lang = "", opts = {}) {
  const rows = hunk.rows || [];
  const baseIdx = [], baseTexts = [];
  const headIdx = [], headTexts = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.base !== null) { baseIdx.push(i); baseTexts.push(r.text); }
    if (r.head !== null) { headIdx.push(i); headTexts.push(r.text); }
  }
  const baseTok = baseTexts.length ? tokenizeCode(baseTexts, lang, opts) : [];
  const headTok = headTexts.length ? tokenizeCode(headTexts, lang, opts) : [];
  const byBase = new Map();
  const byHead = new Map();
  for (let k = 0; k < baseIdx.length; k++) byBase.set(baseIdx[k], baseTok[k]);
  for (let k = 0; k < headIdx.length; k++) byHead.set(headIdx[k], headTok[k]);

  return rows.map((r, i) => {
    let raw = null;
    // A removed row is read on base; an added row and a context row on head, even when head colours nothing: the
    // state of base (a comment the change removed, say) never reaches a row the reader sees as head.
    if (r.change === "del") raw = byBase.get(i);
    else raw = byHead.get(i);
    const tokens = styledOrUndefined(raw, r.text);
    return tokens ? { ...r, tokens } : { ...r };
  });
}
