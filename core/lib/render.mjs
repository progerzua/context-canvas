// Turn a resolved model (describe.mjs + source.mjs) into the data the page template reads,
// and the page itself: bodies with [[…]] links expanded, Markdown rendered, local images
// embedded as data: URIs (the page stays one self-contained file), author colours as CSS.
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { dirname, resolve, extname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { parseRef } from "./describe.mjs";
import { normalizeProvenance } from "../state/dist/reading.js";

const escHtml = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The text shown on a link chip: "C1 · 8–9", "C1 · 8", "C1". */
export function chipText(target) {
  const r = parseRef(target);
  if (!r || r.a === undefined) return r ? r.block : target;
  return `${r.block} · ${r.a === r.b ? r.a : `${r.a}–${r.b}`}`;
}
const refChip = target => `<span class="ref" data-ref="${escHtml(target)}">${escHtml(chipText(target))}</span>`;

/** Expand [[C3:10-12|text]], [[C3]] and [[see:C3]] into the page's link markup. */
export function expandLinks(html) {
  return html.replace(/\[\[(see:)?([^\]|]+?)(?:\|([^\]]*))?\]\]/g, (_, see, target, text) => {
    const t = target.trim();
    if (see) return `<i class="bid">${escHtml(t)}</i>`;
    return text !== undefined && text.trim() ? `${refChip(t)}${text.trim()}` : refChip(t);
  });
}

// ── a small Markdown subset: headings, paragraphs, lists, fenced code, quotes, inline code,
// bold, italic, links, images. Raw HTML passes through, as in Markdown. ──
function mdInline(s) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(`<code>${escHtml(c)}</code>`) - 1}\u0000`);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img src="${src}" alt="${escHtml(alt)}">`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, href) => `<a href="${href}">${t}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<i>$2</i>")
    .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, "$1<i>$2</i>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[+i]);
}
export function markdown(src) {
  const lines = src.replace(/\r\n?/g, "\n").split("\n"), out = [];
  let para = [], list = null;
  const flushPara = () => { if (para.length) out.push(`<p>${mdInline(para.join(" "))}</p>`); para = []; };
  const flushList = () => { if (list) out.push(`<${list.tag}>${list.items.map(i => `<li>${mdInline(i)}</li>`).join("")}</${list.tag}>`); list = null; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if ((m = l.match(/^```(\w*)\s*$/))) {
      flushPara(); flushList();
      const code = [];
      while (++i < lines.length && !/^```\s*$/.test(lines[i])) code.push(lines[i]);
      out.push(`<pre><code>${escHtml(code.join("\n"))}</code></pre>`);
    } else if ((m = l.match(/^(#{1,4})\s+(.*)$/))) {
      flushPara(); flushList(); const n = m[1].length + 2;
      out.push(`<h${Math.min(n, 6)}>${mdInline(m[2])}</h${Math.min(n, 6)}>`);
    } else if ((m = l.match(/^\s*([-*]|\d+[.)])\s+(.*)$/))) {
      flushPara();
      const tag = /\d/.test(m[1]) ? "ol" : "ul";
      if (list && list.tag !== tag) flushList();
      if (!list) list = { tag, items: [] };
      list.items.push(m[2]);
    } else if ((m = l.match(/^>\s?(.*)$/))) {
      flushPara(); flushList(); out.push(`<blockquote>${mdInline(m[1])}</blockquote>`);
    } else if (!l.trim()) { flushPara(); flushList(); }
    else if (list && /^\s{2,}\S/.test(l)) list.items[list.items.length - 1] += " " + l.trim();
    else { flushList(); para.push(l.trim()); }
  }
  flushPara(); flushList();
  return out.join("\n");
}

const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml", ".webp": "image/webp" };

/** Embed local <img src> files as data: URIs, relative to `baseDir`. Remote images are reported. */
export function embedImages(html, baseDir, where, err, warn) {
  return html.replace(/(<img\b[^>]*?\bsrc=)(["'])([^"']+)\2/gi, (all, pre, q, src) => {
    if (/^data:/i.test(src)) return all;
    if (/^[a-z]+:\/\//i.test(src)) { warn(`${where}: image ${src} is remote; the page will not show it offline`); return all; }
    const p = isAbsolute(src) ? src : resolve(baseDir, src);
    const mime = MIME[extname(p).toLowerCase()];
    if (!mime) { err(where, `image ${src}: unsupported type (use ${Object.keys(MIME).join(" ")})`); return all; }
    if (!existsSync(p)) { err(where, `image ${src} not found (looked at ${p})`); return all; }
    return `${pre}${q}data:${mime};base64,${readFileSync(p).toString("base64")}${q}`;
  });
}

const refList = refs => `<ul class="refs">${refs.map(r => `<li>${refChip(r.target)} ${r.text}</li>`).join("")}</ul>`;

const LINK_ORIGINS = new Set(["refs", "inline", "markup", "see"]);

/**
 * PageData.links, the LinkInput list from core/state/links.ts. One record per writing, in the model's
 * order. A see chip stays, with origin "see"; the folded lists are the ones that leave it out.
 * label and origin are the model's when it has them. Until then a chip is see, a refs[] entry is refs,
 * and anything else is inline (page markup is told apart only once the model sets origin).
 */
export function pageLinks(links) {
  if (!Array.isArray(links)) return [];
  const out = [];
  for (const link of links) {
    const to = typeof link.to === "string" ? link.to : typeof link.block === "string" ? link.block : "";
    if (!link || typeof link.from !== "string" || !to) continue;
    const origin = LINK_ORIGINS.has(link.origin)
      ? link.origin
      : link.chip ? "see"
      : typeof link.via === "string" && link.via.includes(".refs[") ? "refs"
      : "inline";
    const item = { from: link.from, to, label: typeof link.label === "string" ? link.label : "", origin };
    if (Number.isInteger(link.a) && Number.isInteger(link.b)) { item.a = link.a; item.b = link.b; }
    out.push(item);
  }
  return out;
}

function bodyHtml(b, reviewDir, err, warn) {
  const where = b.body.file ? `${b.at}.file` : `${b.at}.html`;
  let src = b.body.inline ?? readFileSync(b.body.file, "utf8");
  let html = b.body.format === "md" ? markdown(src) : src;
  html = expandLinks(html);
  html = embedImages(html, b.body.file ? dirname(b.body.file) : reviewDir, where, err, warn);
  if (b.refs.length) html += refList(b.refs);
  return html;
}

// Fallback colours for authors declared without one, light and dark.
const PALETTE = [["#8250df", "#b392f0"], ["#0969da", "#58a6ff"], ["#b35900", "#e3a541"], ["#bf3989", "#f778ba"], ["#0a7b83", "#39c5cf"], ["#7d4e24", "#d4a574"], ["#3d3ab8", "#a5a5ff"], ["#6b6f00", "#c9cc5b"]];

/**
 * Build the page data. Returns { data, errors, warnings }.
 * `data` is what the template reads as DATA; nothing in it is specific to one review.
 */
export function pageData(model) {
  const errors = [], warnings = [];
  const err = (where, msg) => errors.push(`${where}: ${msg}`);
  const warn = msg => warnings.push(msg);
  const reviewDir = model.baseDir || (model.file && model.file !== "<object>" ? dirname(model.file) : process.cwd());

  const authors = Object.values(model.authors).map((a, i) => {
    const [light, dark] = a.color ? [a.color.light, a.color.dark] : PALETTE[i % PALETTE.length];
    return { key: a.key, name: a.name, legend: a.legend, light, dark };
  });

  // The origin of what this page shows. The stamp stays a short label; a short or missing
  // git head is not promoted into a revision. An explanation has no source and sha null.
  const blockProvenance = b => {
    const source = b.source && model.sources ? model.sources[b.source] : null;
    const input = { ns: typeof b.ns === "string" ? b.ns : "", origin: b.origin };
    if (source && source.type === "git") input.headSha = source.headSha ?? null;
    const result = normalizeProvenance(input);
    return result.ok ? result.value : null;
  };

  const blocks = model.blocks.map(b => {
    // A source that did not resolve (partial mode) is not a page error. The block carries the
    // reason and no lines; a block that resolved keeps its segments even when they are empty.
    const failed = b.unresolved || null;
    const o = { id: b.id, kind: b.kind, provenance: failed ? null : blockProvenance(b) };
    if (failed) o.unavailable = { reason: failed.reason, message: failed.message };
    if (b.group) o.group = b.group;
    if (b.width !== undefined) o.width = b.width;
    if (b.kind === "code" || b.kind === "text") {
      // On the page both are line blocks (arrows to lines, clean copy, pins); a text block is marked as such.
      o.kind = "code";
      if (b.kind === "text") o.variant = "text";
      if (b.title) o.title = b.title;
      Object.assign(o, { path: b.path, lang: b.lang, segments: failed ? [] : b.segments });
      if (b.note) o.note = b.note;
      const src = b.source && model.sources ? model.sources[b.source] : null;
      if (src && src.baseNote && !o.note) o.note = src.baseNote;
      if (b.stamp) o.stamp = b.stamp;
      else if (b.origin && b.origin.type === "git" && b.origin.sha) o.stamp = b.origin.sha.slice(0, 7);
      // A code block's own links ("refs") are shown under its code and draw arrows like any other.
      if (b.refs.length) o.html = refList(b.refs);
    } else {
      if (b.kind === "explain") { o.title = b.title; if (b.meta) o.meta = b.meta; }
      if (b.kind === "comment") { o.author = b.author; o.label = b.label; if (b.badge) o.badge = b.badge; }
      o.html = bodyHtml(b, reviewDir, err, warn);
    }
    return o;
  });

  const tours = model.tours.map(t => ({
    id: t.id, title: t.title,
    steps: t.steps.map(s => ({
      title: s.title, caption: s.caption, ...(s.note ? { note: s.note } : {}),
      focus: s.focus.map(f => (f.a === undefined ? f.block : [f.block, f.a, f.b])),
    })),
  }));

  const git = Object.values(model.sources).filter(s => s.type === "git" && s.headSha);
  const commitLine = git.map(s => `${git.length > 1 ? s.name + ": " : ""}код на ${s.headSha.slice(0, 7)}${s.baseSha ? ` · зміни ${s.baseSha.slice(0, 7)}..${s.headSha.slice(0, 7)}` : ""}`).join(" · ");

  const data = {
    review: model.review,
    commitLine,
    head: git.length === 1 ? git[0].headSha.slice(0, 7) : "",
    authors, groups: model.groups, blocks, links: pageLinks(model.links), tours, layout: model.layout,
    arrange: model.arrange && { rows: model.arrange.rows, columns: model.arrange.columns, near: model.arrange.near.map(n => ({ id: n.id, block: n.block, ...(n.a !== undefined ? { a: n.a, b: n.b } : {}) })) },
  };
  return { data, errors, warnings };
}

/** Deep links to every tour step, as the page writes and reads them: index.html#tour=<id>&step=<n> (1-based). */
export function tourLinks(data, page = "index.html") {
  return data.tours.flatMap(t => t.steps.map((s, i) => ({ tour: t.id, step: i + 1, title: s.title, href: `${page}#tour=${encodeURIComponent(t.id)}&step=${i + 1}` })));
}

/** The page: the template with DATA and the author colours filled in. */
// core/state/commands.ts compiled by tsc (npm run build:state); embedded as plain functions in every page.
const CORE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_JS = join(CORE_DIR, "state", "dist", "commands.js");
const STATE_TS = join(CORE_DIR, "state", "commands.ts");
const FRONTEND_DIR = join(CORE_DIR, "frontend");
const FRONTEND_CSS = join(FRONTEND_DIR, "styles.css");
const FRONTEND_ENTRY = join(FRONTEND_DIR, "main.ts");

export function stateScript() {
  if (!existsSync(STATE_JS)) throw new Error(`missing ${STATE_JS}: run npm run build:state`);
  return readFileSync(STATE_JS, "utf8").replace(/^export /gm, "").replace(/<\//g, "<\\/");
}

/** Static canvas stylesheet embedded into every built page so it opens offline with zero network requests. */
export function frontendStyles() {
  return readFileSync(FRONTEND_CSS, "utf8").replace(/<\/(style)/gi, "<\\/$1");
}

function newestTsMtime(dir) {
  let max = 0;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "dist") continue;
    const p = join(dir, ent.name);
    if (ent.isDirectory()) max = Math.max(max, newestTsMtime(p));
    else if (ent.name.endsWith(".ts")) max = Math.max(max, statSync(p).mtimeMs);
  }
  return max;
}

let bundleCache = null;
/**
 * Bundle core/frontend/entry.ts directly from TypeScript sources into an IIFE for inline embedding.
 * In-memory (write: false) and mtime-cached, so CLI builds always embed fresh code without stale dist/.
 */
export function frontendScript() {
  const mtime = Math.max(newestTsMtime(FRONTEND_DIR), existsSync(STATE_TS) ? statSync(STATE_TS).mtimeMs : 0);
  if (bundleCache && bundleCache.mtime === mtime) return bundleCache.code;
  const out = buildSync({
    entryPoints: [FRONTEND_ENTRY],
    bundle: true,
    format: "iife",
    target: "es2022",
    write: false,
  });
  const code = out.outputFiles[0].text.replace(/<\/(script)/gi, "<\\/$1");
  bundleCache = { mtime, code };
  return code;
}

export function renderPage(template, data) {
  const css = data.authors.map(a => `--au-${a.key}: ${a.light};`).join(" ");
  const cssDark = data.authors.map(a => `--au-${a.key}: ${a.dark};`).join(" ");
  const authorCss = `:root { ${css} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${cssDark} } }
:root[data-theme="dark"] { ${cssDark} }
${data.authors.map(a => `.a-${a.key} { --c: var(--au-${a.key}); }`).join("\n")}`;
  const json = JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  let html = template
    .replace("/*__AUTHORS_CSS__*/", () => authorCss)
    .replace("__TITLE__", () => escHtml(data.review.title))
    .replace("/*__DATA__*/null", () => json)
    .replace("/*__STATE__*/", () => stateScript());
  if (html.includes("/*__STYLES__*/")) html = html.replace("/*__STYLES__*/", () => frontendStyles());
  if (html.includes("/*__FRONTEND__*/")) html = html.replace("/*__FRONTEND__*/", () => frontendScript());
  return html;
}

export function renderSplit(template, data) {
  return template.replace("__TITLE__", () => escHtml(data.review.title));
}
