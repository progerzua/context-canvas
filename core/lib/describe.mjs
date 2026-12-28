// Load a review description (review.json), check its structure and turn it into the
// normalized model the rest of the core works from. Format: docs/FORMAT.md.
//
// This module reads no git and renders no HTML. It only answers "is this description
// well formed, and what does it say". Resolving lines against a commit is source.mjs
// (task 2), drawing is the template (task 3).
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve, isAbsolute, extname } from "node:path";
import { homedir } from "node:os";
import { readReference, readFocus, scanMarks, checkFor, asReference, formatWritten as formatSide } from "../state/dist/address.js";
import { normalizeDiff } from "../state/dist/diff.js";

export const FORMAT = "canvas-review/1";
// canvas-review/1.1 is a minor extension: everything of /1 with the same meaning, plus Diff blocks and side addresses.
export const FORMAT_1_1 = "canvas-review/1.1";
export const FORMATS = [FORMAT, FORMAT_1_1];
// Languages the /1 renderer always knew; any other explicit lang is better written in a 1.1 description.
const LANGS_1 = ["py", "md", "text"];
export const MODEL = "canvas-model/1";

export const ID_RE = /^[A-Z]\d+$/;           // what the page's ref syntax understands
const KEY_RE = /^[a-z][a-z0-9_-]*$/;         // review ids, author, group, tour and source keys
const KINDS = ["code", "text", "explain", "comment", "diff"];
// Kinds whose content is lines (read from a file or given inline): they take line ranges and line links.
export const LINE_KINDS = new Set(["code", "text"]);

// A code or Diff block whose author wrote "lang": "text". In the model its lang reads "text" exactly as a guessed one
// does (a path that is not .py or .md), so the page could not tell "plain on purpose" from "not given". The mark lives
// beside the model, never in it: model.json and the page data have no field for it.
const PLAIN_ASKED = new WeakSet();
export const plainAsked = block => PLAIN_ASKED.has(block);
const PLACES = ["auto", "row", "column", "left", "right"];
// Addresses ("C3", "C3:10", "C3:10-12", "shop-money/C3:10-12") and the marks that carry them are read by
// core/state/address.ts, the one grammar of the core. This module adds the checks and the messages.

// Fields each block kind accepts; anything else is reported, so a typo never passes silently.
const COMMON = ["id", "kind", "group", "width", "refs"];
const FIELDS = {
  code: [...COMMON, "source", "path", "lines", "note", "lang", "stamp", "segments", "content", "title"],
  // text: a log, a plain file or inline text, shown literally (no highlighting) with line numbers.
  text: [...COMMON, "source", "path", "lines", "note", "lang", "stamp", "segments", "content", "title"],
  explain: [...COMMON, "title", "meta", "html", "file"],
  comment: [...COMMON, "author", "label", "badge", "html", "file"],
  // diff (canvas-review/1.1): frozen ("base", "head", "hunks") or git ("source", "path" | "paths", "context").
  diff: [...COMMON, "title", "lang", "note", "select", "base", "head", "hunks", "source", "path", "paths", "context"],
};
const TOP = ["$schema", "format", "id", "title", "storageKey", "sources", "authors", "groups", "blocks", "tours", "layout", "arrange"];

/** Parse "C3", "C3:10", "C3:10-12" or "ns/C3:10-12" into { block, a, b } (plus ns for the last). Null when malformed. */
export function parseRef(s) {
  return readReference(s);
}

// How a block kind numbers its lines, for checkFor: one numbering (code, text), base and head (diff), or none.
export const SIDE_KINDS = new Set(["diff"]);
export const lineModel = kind => (LINE_KINDS.has(kind) ? "lines" : SIDE_KINDS.has(kind) ? "sides" : "none");

const expandHome = p => (p.startsWith("~/") ? resolve(homedir(), p.slice(2)) : p);
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Load and normalize a description.
 * @param {string|object} input  path to review.json, or an already parsed object
 * @param {{ baseDir?: string }} opts  where relative paths resolve when input is an object
 * @returns {{ model: object|null, errors: string[], warnings: string[] }}
 */
export function loadReview(input, opts = {}) {
  let raw, baseDir = opts.baseDir || process.cwd(), file = "<object>";
  if (typeof input === "string") {
    file = resolve(input);
    baseDir = dirname(file);
    try { raw = JSON.parse(readFileSync(file, "utf8")); }
    catch (e) { return { model: null, errors: [`${file}: ${e.message}`], warnings: [] }; }
  } else raw = input;
  return normalize(raw, { baseDir, file });
}

// external(id) -> kind | null: inside a project, resolves "ns/C3" to a block of another namespace. Without it,
// a namespaced ref is an error (a review on its own has no other namespaces).
export function normalize(raw, { baseDir, file = "<object>", external = null }) {
  const errors = [], warnings = [];
  const err = (where, msg) => errors.push(`${where}: ${msg}`);
  const unknown = (where, obj, allowed) => {
    for (const k of Object.keys(obj)) if (!allowed.includes(k)) err(where, `unknown field "${k}"`);
  };
  const path = p => { const e = expandHome(p); return isAbsolute(e) ? e : resolve(baseDir, e); };

  if (!isObj(raw)) return { model: null, errors: [`${file}: the description must be a JSON object`], warnings };
  unknown("(top)", raw, TOP);
  // An editor hint only. Never resolve a user-supplied schema path or URL.
  if (raw.$schema !== undefined && (typeof raw.$schema !== "string" || !raw.$schema.trim())) {
    err("$schema", "must be a non-empty string");
  }
  if (!FORMATS.includes(raw.format)) err("format", `expected "${FORMAT}" or "${FORMAT_1_1}" (the versions this renderer reads), got ${JSON.stringify(raw.format)}`);
  const v11 = raw.format === FORMAT_1_1;
  const needs11 = what => `${what} needs "format": "${FORMAT_1_1}" (this description says ${JSON.stringify(raw.format)}; 1.1 reads every 1 description the same way)`;
  if (typeof raw.id !== "string" || !KEY_RE.test(raw.id)) err("id", `review id must match ${KEY_RE} (it keys the reader's saved layout), got ${JSON.stringify(raw.id)}`);
  const review = { id: raw.id, title: raw.title ?? raw.id, storageKey: raw.storageKey ?? `canvas:${raw.id}` };
  if (raw.storageKey !== undefined && (typeof raw.storageKey !== "string" || !raw.storageKey)) err("storageKey", "must be a non-empty string");

  // ── sources ──
  const sources = {};
  if (raw.sources !== undefined && !isObj(raw.sources)) err("sources", "must be an object of named sources");
  for (const [name, s] of Object.entries(isObj(raw.sources) ? raw.sources : {})) {
    const at = `sources.${name}`;
    if (!KEY_RE.test(name)) err(at, `source name must match ${KEY_RE}`);
    if (!isObj(s)) { err(at, "must be an object"); continue; }
    unknown(at, s, ["repo", "base", "head", "dir"]);
    if (s.dir !== undefined) {                 // plain folder: no commit, no "added" marks
      if (s.repo !== undefined) err(at, `give either "repo" (git) or "dir" (plain folder), not both`);
      if (typeof s.dir !== "string" || !s.dir) { err(`${at}.dir`, `must be a path to a folder (got ${JSON.stringify(s.dir)})`); continue; }
      sources[name] = { name, type: "dir", dir: path(s.dir) };
      continue;
    }
    if (typeof s.repo !== "string" || !s.repo) err(`${at}.repo`, `a path to a git repository is required (got ${JSON.stringify(s.repo)})`);
    if (typeof s.head !== "string" || !s.head) err(at, `"head" (the reviewed commit) is required`);
    if (s.base !== undefined && (typeof s.base !== "string" || !s.base)) err(at, `"base" must be a commit or omitted`);
    // head/base: as written in the description; headSha/baseSha: confirmed by git (source.mjs), null until then.
    sources[name] = { name, type: "git", repo: typeof s.repo === "string" && s.repo ? path(s.repo) : null, head: s.head, base: s.base ?? null, headSha: null, baseSha: null };
  }
  const sourceNames = Object.keys(sources);
  const defaultSource = sources.main ? "main" : sourceNames.length === 1 ? sourceNames[0] : null;

  // ── authors ──
  const authors = {};
  if (raw.authors !== undefined && !isObj(raw.authors)) err("authors", "must be an object keyed by author");
  for (const [key, a] of Object.entries(isObj(raw.authors) ? raw.authors : {})) {
    const at = `authors.${key}`;
    if (!KEY_RE.test(key)) err(at, `author key must match ${KEY_RE} (it becomes a CSS class)`);
    const v = typeof a === "string" ? { name: a } : a;
    if (!isObj(v)) { err(at, "must be a name or an object"); continue; }
    unknown(at, v, ["name", "color", "legend"]);
    let color = v.color ?? null;
    if (typeof color === "string") color = { light: color, dark: color };
    if (color !== null && !(isObj(color) && typeof color.light === "string" && typeof color.dark === "string")) err(`${at}.color`, `must be "#rrggbb" or { "light": …, "dark": … }`);
    authors[key] = { key, name: v.name ?? key, color, legend: v.legend ?? null };
  }

  // ── groups ──
  const groups = {};
  if (raw.groups !== undefined && !isObj(raw.groups)) err("groups", "must be an object keyed by group");
  for (const [key, g] of Object.entries(isObj(raw.groups) ? raw.groups : {})) {
    const at = `groups.${key}`;
    if (!KEY_RE.test(key)) err(at, `group key must match ${KEY_RE}`);
    const v = typeof g === "string" ? { title: g } : g;
    if (!isObj(v)) { err(at, "must be a title or an object"); continue; }
    unknown(at, v, ["title", "place"]);
    const place = v.place ?? "auto";
    if (!PLACES.includes(place)) err(`${at}.place`, `must be one of ${PLACES.join(", ")}`);
    groups[key] = { key, title: v.title ?? key, place };
  }

  // ── blocks ──
  const blocks = [], seen = new Map(), links = [];
  if (!Array.isArray(raw.blocks) || raw.blocks.length === 0) err("blocks", "must be a non-empty array");
  (Array.isArray(raw.blocks) ? raw.blocks : []).forEach((b, i) => {
    const at = `blocks[${i}]${isObj(b) && typeof b.id === "string" ? ` (${b.id})` : ""}`;
    if (!isObj(b)) return err(at, "must be an object");
    if (typeof b.id !== "string" || !ID_RE.test(b.id)) err(at, `id must match ${ID_RE}, for example "C3" (got ${JSON.stringify(b.id)})`);
    else if (/^P\d+$/.test(b.id)) err(at, `ids "P<n>" are taken by the reader's pins`);
    else if (seen.has(b.id)) err(at, `duplicate id, first used at blocks[${seen.get(b.id)}]`);
    else seen.set(b.id, i);
    if (!KINDS.includes(b.kind)) return err(at, `kind must be one of ${KINDS.join(", ")} (got ${JSON.stringify(b.kind)})`);
    if (b.kind === "diff" && !v11) return err(at, needs11(`kind "diff"`));
    unknown(at, b, FIELDS[b.kind]);

    const out = { id: b.id, kind: b.kind, at };
    if (b.group !== undefined) {
      if (!groups[b.group]) err(`${at}.group`, `"${b.group}" is not declared in "groups"`);
      out.group = b.group;
    }
    if (b.width !== undefined) {
      if (!(b.width === "wide" || (Number.isInteger(b.width) && b.width >= 200 && b.width <= 2400))) err(`${at}.width`, `must be "wide" or a pixel width 200–2400`);
      out.width = b.width;
    }

    if (LINE_KINDS.has(b.kind)) {
      Object.assign(out, codeBlock(b, at));
      if (b.kind === "code" && b.lang === "text") PLAIN_ASKED.add(out);
    } else if (b.kind === "diff") {
      Object.assign(out, diffBlock(b, at));
      if (b.lang === "text") PLAIN_ASKED.add(out);
    } else {
      if (b.kind === "explain") { out.title = b.title ?? b.id; if (b.meta !== undefined) out.meta = String(b.meta); }
      if (b.kind === "comment") {
        if (typeof b.author !== "string") err(at, `a comment needs an "author"`);
        else if (!authors[b.author]) err(`${at}.author`, `"${b.author}" is not declared in "authors"`);
        out.author = b.author;
        out.label = b.label ?? "";
        if (b.badge !== undefined) out.badge = String(b.badge);
      }
      out.body = body(b, at);
    }

    // Links: the "refs" list, and [[…]] marks inside the body (inline or read from its file).
    out.refs = [];
    if (b.refs !== undefined) {
      if (!Array.isArray(b.refs)) err(`${at}.refs`, `must be a list of ["C3:10-12", "text"] or "C3"`);
      else b.refs.forEach((r, k) => {
        const [target, text = ""] = Array.isArray(r) ? r : [r];
        const t = parseRef(target);
        if (!t) return err(`${at}.refs[${k}]`, `"${target}" is not a ref; write "C3", "C3:10" or "C3:10-12"`);
        if (t.a !== undefined && t.b < t.a) return err(`${at}.refs[${k}]`, `range ${target} ends before it starts`);
        out.refs.push({ target, text: String(text) });
        links.push({ from: b.id, ...t, label: String(text).trim(), origin: "refs", via: `${at}.refs[${k}]` });
      });
    }
    if (out.body) {
      const text = out.body.inline ?? readFileSync(out.body.file, "utf8");
      for (const l of scanInline(text, out.body.inline !== undefined ? `${at}.html` : `${at}.file (${b.file})`, err)) links.push({ from: b.id, ...l });
    }
    blocks.push(out);
  });

  function codeBlock(b, at) {
    const out = {};
    if (b.title !== undefined) out.title = String(b.title);
    if (b.content !== undefined) {
      // Inline content: the text is in the description. "lines" may still pick ranges of it.
      if (typeof b.content !== "string") err(`${at}.content`, "must be a string");
      for (const k of ["segments", "source"]) if (b[k] !== undefined) err(at, `give either "content" (inline) or "${k}", not both`);
      const text = typeof b.content === "string" ? b.content : "";
      const all = text.split("\n"); if (all.length > 1 && all.at(-1) === "") all.pop();
      const rs = ranges(b.lines, `${at}.lines`);
      const pick = rs === "all" ? [{ from: 1, to: all.length }] : rs;
      out.segments = [];
      pick.forEach((r, k) => {
        if (r.to > all.length) return err(`${at}.lines[${k}]`, `${r.from}–${r.to} is past the end of the content, which has ${all.length} lines`);
        out.segments.push({ start: r.from, ...(r.label ? { label: r.label } : {}), lines: all.slice(r.from - 1, r.to).map((t, i) => ({ n: r.from + i, text: t, added: false })) });
      });
      out.path = typeof b.path === "string" ? b.path : "";
      out.origin = { type: "inline" };
      out.ranges = rs;
    } else if (b.segments !== undefined) {
      // Already resolved code (a snapshot, for example data taken from a built page). No git is read.
      if (!Array.isArray(b.segments) || !b.segments.length) err(`${at}.segments`, "must be a non-empty array");
      else checkSegments(b.segments, `${at}.segments`);
      if (b.lines !== undefined) err(at, `give either "lines" (read from the source) or "segments" (inline code), not both`);
      out.segments = Array.isArray(b.segments) ? b.segments.map(s => isObj(s) && Array.isArray(s.lines) ? { ...s, lines: s.lines.map(l => ({ ...l, added: l.added === true })) } : s) : b.segments;
      out.path = typeof b.path === "string" ? b.path : "";
      out.origin = { type: "inline" };
    } else {
      if (typeof b.path !== "string" || !b.path) err(at, `a ${b.kind} block needs "path" (relative to the source root) or "content"`);
      out.path = b.path;
      const src = b.source ?? defaultSource;
      if (src === null) err(at, sourceNames.length ? `several sources are declared; name one with "source"` : `no "sources" declared`);
      else if (!sources[src]) err(`${at}.source`, `"${src}" is not declared in "sources"`);
      out.source = src;
      const s = sources[src];
      out.origin = s ? (s.type === "git"
        ? { type: "git", source: src, repo: s.repo, path: b.path, headRef: s.head, baseRef: s.base, sha: null, baseSha: null }
        : { type: "dir", source: src, dir: s.dir, path: b.path }) : null;
      out.ranges = ranges(b.lines, `${at}.lines`);
    }
    if (b.note !== undefined) out.note = String(b.note);
    if (b.stamp !== undefined) out.stamp = String(b.stamp);
    // A text block is shown as it is unless a language is asked for; code guesses it from the file name.
    out.lang = b.lang ?? (b.kind === "text" ? "text" : langOf(out.path));
    if (!v11 && b.lang !== undefined && !LANGS_1.includes(b.lang)) warnings.push(`${at}.lang: "${b.lang}" is beyond the languages of ${FORMAT} (${LANGS_1.join(", ")}); a ${FORMAT_1_1} description says so explicitly`);
    return out;
  }

  // A Diff block: frozen hunks (normalized and checked here, no git) or a git pair (read by source.mjs).
  function diffBlock(b, at) {
    const out = {};
    if (b.title !== undefined) out.title = String(b.title);
    if (b.note !== undefined) out.note = String(b.note);
    let shown = "";
    if (b.hunks !== undefined) {
      for (const k of ["source", "path", "paths", "context"]) if (b[k] !== undefined) err(at, `give either "hunks" (a frozen diff) or "${k}" (a git diff), not both`);
      for (const k of ["base", "head"]) if (!(k in b)) err(at, `a frozen diff needs "${k}": { "path": … }, or null for a missing side`);
      const r = normalizeDiff({ origin: "frozen", base: b.base ?? null, head: b.head ?? null, hunks: b.hunks }, b.select);
      for (const p of r.problems) err(p.where ? `${at}.${p.where}` : at, p.message);
      out.diff = r.model;
      out.origin = { type: "frozen" };
      shown = (isObj(b.head) && typeof b.head.path === "string" ? b.head.path : isObj(b.base) && typeof b.base.path === "string" ? b.base.path : "");
    } else {
      if (b.base !== undefined || b.head !== undefined) err(at, `"base" and "head" describe a frozen diff (with "hunks"); a git diff names "path" or "paths"`);
      let paths = null;
      if ((b.path === undefined) === (b.paths === undefined)) err(at, `a git diff names "path" (the same path on both sides) or "paths": { "base": …, "head": … } (a rename): exactly one`);
      else if (b.path !== undefined) {
        if (typeof b.path !== "string" || !b.path) err(`${at}.path`, "must be a path relative to the source root");
        else paths = { base: b.path, head: b.path };
      } else if (!isObj(b.paths) || typeof b.paths.base !== "string" || !b.paths.base || typeof b.paths.head !== "string" || !b.paths.head || Object.keys(b.paths).some(k => k !== "base" && k !== "head")) {
        err(`${at}.paths`, `must be { "base": "<old path>", "head": "<new path>" }`);
      } else paths = { base: b.paths.base, head: b.paths.head };
      const context = b.context ?? 3;
      if (!Number.isInteger(context) || context < 0) err(`${at}.context`, `must be a whole number of lines ≥ 0 (default 3)`);
      const src = b.source ?? defaultSource;
      if (src === null) err(at, sourceNames.length ? `several sources are declared; name one with "source"` : `a git diff needs a git source in "sources"`);
      else if (!sources[src]) err(`${at}.source`, `"${src}" is not declared in "sources"`);
      else if (sources[src].type !== "git") err(`${at}.source`, `"${src}" is a folder; a diff needs a git source with "base" and "head"`);
      else if (!sources[src].base) err(`${at}.source`, `"${src}" has no "base"; a diff compares base and head`);
      out.source = src;
      out.gitDiff = { paths, context, ...(b.select !== undefined ? { select: b.select } : {}) };
      const s = sources[src];
      out.origin = s && s.type === "git" ? { type: "git", source: src, repo: s.repo, headRef: s.head, baseRef: s.base, sha: null, baseSha: null } : null;
      shown = paths ? paths.head : "";
    }
    out.path = shown;
    out.lang = b.lang ?? langOf(shown);
    return out;
  }

  // Inline code must look exactly like code read from a source: each segment a run of consecutive
  // lines starting at "start", segments top to bottom without overlap.
  function checkSegments(segs, at) {
    let prevEnd = 0;
    segs.forEach((s, k) => {
      const w = `${at}[${k}]`;
      if (!isObj(s)) return err(w, `must be { "start", "label"?, "lines": [{ "n", "text", "added"? }] }`);
      unknown(w, s, ["start", "label", "lines"]);
      if (!Number.isInteger(s.start) || s.start < 1) return err(`${w}.start`, `must be a line number ≥ 1 (got ${JSON.stringify(s.start)})`);
      if (s.label !== undefined && typeof s.label !== "string") err(`${w}.label`, "must be a string");
      if (!Array.isArray(s.lines) || !s.lines.length) return err(`${w}.lines`, "must be a non-empty array");
      for (const [i, l] of s.lines.entries()) {
        const wl = `${w}.lines[${i}]`;
        if (!isObj(l)) return err(wl, `must be { "n", "text", "added"? }`);
        unknown(wl, l, ["n", "text", "added"]);
        if (l.n !== s.start + i) return err(`${wl}.n`, `expected ${s.start + i} (lines run on from "start" ${s.start}), got ${JSON.stringify(l.n)}`);
        if (typeof l.text !== "string") return err(`${wl}.text`, "must be a string");
        if (l.added !== undefined && typeof l.added !== "boolean") return err(`${wl}.added`, "must be true or false");
      }
      if (s.start <= prevEnd) return err(w, `starts at ${s.start}, inside or before the previous segment (ends at ${prevEnd}); list segments top to bottom`);
      prevEnd = s.start + s.lines.length - 1;
    });
  }

  function ranges(v, at) {
    if (v === undefined || v === "all") return "all";
    if (!Array.isArray(v) || !v.length) { err(at, `must be "all" or a list of ranges`); return []; }
    const out = [];
    v.forEach((r, k) => {
      const w = `${at}[${k}]`;
      let x;
      if (Array.isArray(r)) x = { from: r[0], to: r[1], label: r[2] };
      else if (isObj(r)) {
        unknown(w, r, ["from", "to", "label", "anchor"]);
        x = { from: r.from, to: r.to ?? r.from, label: r.label, anchor: r.anchor };
      } else return err(w, `must be [from, to, "label"] or { "from", "to", "label", "anchor" }`);
      if (!Number.isInteger(x.from) || x.from < 1) return err(w, `"from" must be a line number ≥ 1`);
      if (!Number.isInteger(x.to) || x.to < x.from) return err(w, `"to" must be a line number ≥ "from"`);
      const prev = out[out.length - 1];
      if (prev && x.from <= prev.to) return err(w, `overlaps or comes before the previous range (${prev.from}–${prev.to}); list ranges top to bottom`);
      // anchor: kept as given, never read here. Stage 2.5 (re-anchoring after head moves) fills and uses it.
      if (x.anchor !== undefined && !isObj(x.anchor)) return err(`${w}.anchor`, "must be an object (reserved for stage 2.5)");
      out.push({ from: x.from, to: x.to, ...(x.label ? { label: String(x.label) } : {}), ...(x.anchor ? { anchor: x.anchor } : {}) });
    });
    return out;
  }

  function body(b, at) {
    const hasHtml = b.html !== undefined, hasFile = b.file !== undefined;
    if (hasHtml === hasFile) { err(at, `give exactly one of "html" (inline) or "file" (.html or .md next to the description)`); return null; }
    if (hasHtml) {
      if (typeof b.html !== "string") { err(`${at}.html`, "must be a string"); return null; }
      return { inline: b.html, format: "html" };
    }
    const p = typeof b.file === "string" ? path(b.file) : null;
    const ext = p && extname(p).toLowerCase();
    if (!p || ![".html", ".md"].includes(ext)) { err(`${at}.file`, `must be a .html or .md path`); return null; }
    if (!existsSync(p)) { err(`${at}.file`, `not found: ${p}`); return null; }
    return { file: p, format: ext === ".md" ? "md" : "html" };
  }

  // ── tours ──
  const tours = [], tourIds = new Set();
  if (raw.tours !== undefined && !Array.isArray(raw.tours)) err("tours", "must be an array");
  (Array.isArray(raw.tours) ? raw.tours : []).forEach((t, i) => {
    const at = `tours[${i}]${isObj(t) && t.id ? ` (${t.id})` : ""}`;
    if (!isObj(t)) return err(at, "must be an object");
    unknown(at, t, ["id", "title", "steps"]);
    if (typeof t.id !== "string" || !KEY_RE.test(t.id)) err(at, `tour id must match ${KEY_RE} (it is used in links: #tour=<id>)`);
    else if (tourIds.has(t.id)) err(at, "duplicate tour id");
    tourIds.add(t.id);
    if (!Array.isArray(t.steps) || !t.steps.length) return err(`${at}.steps`, "must be a non-empty array");
    const steps = t.steps.map((s, k) => {
      const w = `${at}.steps[${k}]`;
      if (!isObj(s)) { err(w, "must be an object"); return null; }
      unknown(w, s, ["title", "focus", "caption", "note"]);
      if (typeof s.caption !== "string" || !s.caption.trim()) err(`${w}.caption`, "is required");
      if (!Array.isArray(s.focus) || !s.focus.length) { err(`${w}.focus`, `must list blocks or ranges, e.g. ["E1", "C3:10-20"]`); return null; }
      const focus = [];
      s.focus.forEach((f, n) => {
        // "C3:10-20", "E1", or the prototype's ["C3", 10, 20]
        const r = readFocus(f);
        if (!r) return err(`${w}.focus[${n}]`, `${JSON.stringify(f)} is not "E1" or "C3:10-20"`);
        if (r.a !== undefined && r.b < r.a) return err(`${w}.focus[${n}]`, `range ends before it starts`);
        focus.push({ ...r, via: `${w}.focus[${n}]` });
      });
      return { title: s.title ?? "", caption: s.caption ?? "", focus, ...(s.note ? { note: String(s.note) } : {}) };
    }).filter(Boolean);
    tours.push({ id: t.id, title: t.title ?? t.id, steps, at });
  });

  // ── layout baked into the description (optional; the reader's own moves always win) ──
  let layout = null;
  if (raw.layout !== undefined) {
    const lp = typeof raw.layout === "string" ? path(raw.layout) : null;
    let pos = isObj(raw.layout) ? raw.layout : null;
    if (lp) {
      if (!existsSync(lp)) err("layout", `not found: ${lp}`);
      else try { const j = JSON.parse(readFileSync(lp, "utf8")); pos = j.positions ?? j; } catch (e) { err("layout", e.message); }
    }
    if (pos && !Object.values(pos).every(p => isObj(p) && Number.isFinite(p.x) && Number.isFinite(p.y))) err("layout", `positions must be { "C3": { "x": 0, "y": 0 } }`);
    else if (pos) layout = pos;
    else if (!lp) err("layout", "must be a path to layout.json or an object of positions");
  }

  // ── arrange: the author says what goes together; the page computes the pixels ──
  // rows: sequences laid left to right, one under another, on top. columns: sequences stacked top to bottom,
  // side by side, under the rows. near: "put this block beside that block (or line)"; the target must be in a
  // column, and the block goes to the lane right of that column, at the height of the target line.
  let arrange = null;
  if (raw.arrange !== undefined) {
    const A = raw.arrange;
    if (!isObj(A)) err("arrange", `must be { "rows": [[…]], "columns": [[…]], "near": { "Q2": "C1:107" } }`);
    else {
      unknown("arrange", A, ["rows", "columns", "near"]);
      const placedAt = new Map();               // id -> where it is placed by a structure
      const seq = (name) => {
        const v = A[name];
        if (v === undefined) return [];
        if (!Array.isArray(v) || !v.every(Array.isArray)) { err(`arrange.${name}`, `must be a list of lists of block ids, e.g. [["C1", "C2"], ["C3"]]`); return []; }
        return v.map((list, i) => list.filter((id, k) => {
          const w = `arrange.${name}[${i}][${k}]`;
          if (typeof id !== "string" || !seen.has(id)) { err(w, `${JSON.stringify(id)} is not a block`); return false; }
          if (placedAt.has(id)) { err(w, `${id} is already placed at ${placedAt.get(id)}; a block goes in one place`); return false; }
          placedAt.set(id, w);
          return true;
        }));
      };
      const rows = seq("rows"), columns = seq("columns");
      const inColumn = new Set(columns.flat());
      const near = [];
      if (A.near !== undefined) {
        if (!isObj(A.near)) err("arrange.near", `must be { "Q2": "C1:107", "R3": "C17" }`);
        else for (const [id, target] of Object.entries(A.near)) {
          const w = `arrange.near.${id}`;
          if (!seen.has(id)) { err(w, `${id} is not a block`); continue; }
          if (placedAt.has(id)) { err(w, `${id} is already placed at ${placedAt.get(id)}; near is for blocks not in rows or columns`); continue; }
          const t = parseRef(target);
          if (!t) { err(w, `${JSON.stringify(target)} is not "C1" or "C1:107"`); continue; }
          if (t.a !== undefined && t.b < t.a) { err(w, `range ${target} ends before it starts`); continue; }
          if (!seen.has(t.block)) { err(w, `points at missing block ${t.block}`); continue; }
          if (!inColumn.has(t.block)) { err(w, `${t.block} is not in arrange.columns; near puts a block beside a column`); continue; }
          if (t.side && !v11) { err(w, needs11(`the side address "${formatSide(t)}"`)); continue; }
          const fit = checkFor(asReference(t), lineModel(blocks[seen.get(t.block)].kind));
          if (fit === "no-lines") { err(w, `${t.block} is not a code or text block, so it has no lines`); continue; }
          if (fit === "needs-side") { err(w, `${t.block} is a diff block with two numberings: name the side, "${t.block}:base:${t.a}" or "${t.block}:head:${t.a}"`); continue; }
          if (fit === "unexpected-side") { err(w, `${t.block} has one numbering, so "${formatSide(t)}" names no side; write "${t.block}:${t.a}"`); continue; }
          placedAt.set(id, w);
          near.push({ id, ...t, via: w });
        }
      }
      arrange = { rows, columns, near };
    }
  }

  // Structural check of link and tour targets: the block must exist. Whether the LINES exist
  // needs the code itself and is checked after the source is read (task 2).
  // A target is a block of this description, or (in a project) "ns/C3" of another namespace.
  const kindOf = r => r.ns ? (external ? external(r.block) : undefined) : (seen.has(r.block) ? blocks[seen.get(r.block)]?.kind : null);
  const check = (r, via, missing) => {
    if (r.side && !v11) return err(via, needs11(`the side address "${formatSide(r)}"`));
    const k = kindOf(r);
    if (k === undefined) return err(via, `"${r.block}" names another namespace; that is only valid inside a project`);
    if (!k) return err(via, `${missing} ${r.block}`);
    const fit = checkFor(asReference(r), lineModel(k));
    if (fit === "no-lines") err(via, `${r.block} is not a code block, so "${r.block}:${r.a}" has no lines; point at the whole block instead`);
    else if (fit === "needs-side") err(via, `${r.block} is a diff block with two numberings: name the side, "${r.block}:base:${r.a}" or "${r.block}:head:${r.a}"`);
    else if (fit === "unexpected-side") err(via, `${r.block} has one numbering, so "${r.block}:${r.side}:${r.a}" names no side; write "${r.block}:${r.a}"`);
  };
  for (const l of links) check(l, l.via, "points at missing block");
  for (const t of tours) for (const s of t.steps) for (const f of s.focus) check(f, f.via, "missing block");

  if (!tours.length) warnings.push("no tours declared");
  const model = errors.length ? null : { format: MODEL, review, sources, authors, groups, blocks, links, tours, layout, arrange, file, baseDir };
  return { model, errors, warnings };
}

/** Find [[C3:10-12|text]] and [[see:C3]] marks in an HTML or Markdown body. */
export function scanInline(text, where, err = () => {}) {
  const out = [];
  const marks = scanMarks(text);
  // Checked pass by pass (marks, then markup, then bid chips), so problems are reported in the order they always were.
  for (const m of marks.filter(m => m.form === "inline" || m.form === "see")) {
    const see = m.form === "see";
    const t = readReference(m.text);
    if (!t) { err(where, `"[[${see ? "see:" : ""}${m.text}${m.label !== undefined ? `|${m.label}` : ""}]]" is not a ref; write [[C3:10-12|text]] or [[see:C3]]`); continue; }
    if (see && t.a !== undefined) { err(where, `[[see:…]] names a whole block, without lines`); continue; }
    if (t.a !== undefined && t.b < t.a) { err(where, `range ${m.text} ends before it starts`); continue; }
    // label: the author's text after "|" ("" when none); origin: a see chip, or an inline link.
    out.push({ at: m.at, ...t, ...(see ? { chip: true } : {}), label: see ? "" : (m.label ?? "").trim(), origin: see ? "see" : "inline", via: where });
  }
  // Links written as page markup (as the prototype did): data-ref="C3:10-12" draws an arrow, and
  // <i class="bid">C3</i> is a chip. They are checked exactly like [[…]].
  for (const m of marks.filter(m => m.form === "markup")) {
    const t = readReference(m.text);
    if (!t) { err(where, `data-ref="${m.text}" is not a ref; write "C3", "C3:10" or "C3:10-12"`); continue; }
    if (t.a !== undefined && t.b < t.a) { err(where, `range ${m.text} ends before it starts`); continue; }
    out.push({ at: m.at, ...t, label: "", origin: "markup", via: where });
  }
  for (const m of marks.filter(m => m.form === "bid")) {
    const t = readReference(m.text);
    if (!t || t.a !== undefined) { err(where, `<i class="bid">${m.text}</i> must name a block id`); continue; }
    out.push({ at: m.at, ...t, chip: true, label: "", origin: "see", via: where });
  }
  // In the order they are written in the text, whichever way each was written.
  return out.sort((x, y) => x.at - y.at).map(({ at, ...l }) => l);
}

function langOf(path) {
  const e = extname(path || "").toLowerCase();
  return e === ".py" ? "py" : e === ".md" ? "md" : "text";
}
