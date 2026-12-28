// A Project owns blocks (with stable ids) and the links between them; each Canvas is a named set of
// placements of those blocks, with its own view. One block can be placed on many canvases. Format
// canvas-project/1, described in docs/FORMAT.md.
//
// Block identity. The project's own blocks keep plain ids ("N1"). Blocks of an imported review get the
// review's namespace: "shop-money/C1". So C1 of two reviews in one project are two different blocks, and
// a link may cross namespaces ("[[shop-money/C1:8-9]]" in a project block). Inside an imported review,
// links stay as they were (local "C1" means that review's C1).
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadReview, normalize, parseRef } from "./describe.mjs";
import { formatWritten, qualifyMarkup, asReference } from "../state/dist/address.js";
import { rowsOfLines, indexRows, resolveRange } from "../state/dist/diff.js";
import { resolveModel } from "./source.mjs";

export const PROJECT_FORMAT = "canvas-project/1";
// A Project (and the Workspace that reads it) does not show Diff blocks yet: refused when loaded, so nothing is written.
const NO_DIFF = "Diff blocks are not supported in a Project yet (a Project shows code, text, explanations and comments); build the review with Diff blocks on its own";
export const PROJECT_MODEL = "canvas-project-model/1";
const KEY_RE = /^[a-z][a-z0-9_-]*$/;
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

/** The global id of a block: "C1" for the project's own, "ns/C1" for an imported review's. */
export const gid = (ns, id) => (ns ? `${ns}/${id}` : id);

/**
 * Load and check a project.
 * @param {string|object} input  path to project.json, or a parsed object
 * @param {{ baseDir?: string, resolve?: boolean | "partial" }} opts
 *   resolve true reads code and fails the model when a source does not resolve (static build).
 *   resolve "partial" does the same read, but a source that does not resolve marks its blocks
 *   unresolved instead of failing the model. Structural errors still fail it.
 * @returns {{ model, errors: string[], warnings: string[] }}
 */
export function loadProject(input, opts = {}) {
  let raw, baseDir = opts.baseDir || process.cwd(), file = "<object>";
  if (typeof input === "string") {
    file = resolve(input); baseDir = dirname(file);
    try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e) { return { model: null, errors: [`${file}: ${e.message}`], warnings: [] }; }
  } else raw = input;
  const errors = [], warnings = [];
  const err = (w, m) => errors.push(`${w}: ${m}`);
  const unknown = (w, o, allowed) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) err(w, `unknown field "${k}"`); };
  if (!isObj(raw)) return { model: null, errors: [`${file}: a project must be a JSON object`], warnings };

  unknown("(top)", raw, ["format", "id", "title", "sources", "authors", "groups", "blocks", "imports", "canvases"]);
  if (raw.format !== PROJECT_FORMAT) err("format", `expected "${PROJECT_FORMAT}", got ${JSON.stringify(raw.format)}`);
  if (typeof raw.id !== "string" || !KEY_RE.test(raw.id)) err("id", `project id must match ${KEY_RE}`);
  // A project needs only a name; PRs and repositories can come later.
  if (typeof raw.title !== "string" || !raw.title.trim()) err("title", "a project needs a name");

  // ── imports: reviews whose blocks join the project under a namespace ──
  const spaces = new Map();          // ns -> { model, file, at }
  const files = new Map();           // review file -> at
  if (raw.imports !== undefined && !Array.isArray(raw.imports)) err("imports", "must be a list of { \"review\": <folder or review.json>, \"as\"?: <namespace> }");
  (Array.isArray(raw.imports) ? raw.imports : []).forEach((im, i) => {
    const w = `imports[${i}]`;
    if (!isObj(im)) return err(w, "must be an object");
    unknown(w, im, ["review", "as"]);
    if (typeof im.review !== "string") return err(w, `"review" is required`);
    let f = resolve(baseDir, im.review);
    try { if (statSync(f).isDirectory()) f = join(f, "review.json"); statSync(f); } catch { return err(`${w}.review`, `not found: ${f}`); }
    if (files.has(f)) return err(w, `the same review is already imported at ${files.get(f)}; import it once and place its blocks on several canvases`);
    files.set(f, w);
    const r = loadReview(f);
    if (r.errors.length) return r.errors.forEach(e => err(`${w} (${im.review})`, e));
    const diffs = r.model.blocks.filter(b => b.kind === "diff").map(b => b.id);
    if (diffs.length) return err(`${w} (${im.review})`, `${diffs.join(", ")}: ${NO_DIFF}`);
    // An explicit "as" must be a string: KEY_RE.test(["money"]) would coerce the array to "money" and let it
    // slip past the namespace check below.
    if (im.as !== undefined && typeof im.as !== "string") return err(`${w}.as`, `must be a string (got ${JSON.stringify(im.as)})`);
    const ns = im.as ?? r.model.review.id;
    if (!KEY_RE.test(ns)) return err(`${w}.as`, `namespace must match ${KEY_RE}`);
    if (spaces.has(ns)) return err(w, `namespace "${ns}" is already used by ${spaces.get(ns).at}; give one of them "as"`);
    spaces.set(ns, { model: r.model, file: f, at: w });
  });

  // ── the project's own blocks: checked by the review rules, with links into the namespaces ──
  const importedKind = new Map();
  for (const [ns, s] of spaces) for (const b of s.model.blocks) importedKind.set(gid(ns, b.id), b.kind);
  let own = null;
  const ownDiffs = Array.isArray(raw.blocks) ? raw.blocks.map((b, i) => [b, i]).filter(([b]) => isObj(b) && b.kind === "diff") : [];
  for (const [b, i] of ownDiffs) err(`blocks[${i}]${typeof b.id === "string" ? ` (${b.id})` : ""}`, NO_DIFF);
  if (raw.blocks !== undefined && !ownDiffs.length) {
    if (!Array.isArray(raw.blocks)) err("blocks", "must be an array");
    else if (raw.blocks.length) {
      const r = normalize({ format: "canvas-review/1", id: typeof raw.id === "string" && KEY_RE.test(raw.id) ? raw.id : "project",
        ...(raw.sources ? { sources: raw.sources } : {}), ...(raw.authors ? { authors: raw.authors } : {}), ...(raw.groups ? { groups: raw.groups } : {}),
        blocks: raw.blocks, tours: [] }, { baseDir, file, external: g => importedKind.get(g) ?? null });
      r.errors.forEach(e => errors.push(e));
      own = r.model;
    }
  }

  // ── all blocks by global id ──
  // A global id never names two blocks: a collision is reported, never resolved by overwriting.
  const blocks = new Map();          // gid -> { gid, ns, id, kind, block }
  const add = (g, v, where) => { if (blocks.has(g)) return err(where, `block id ${g} collides with another block of this project`); blocks.set(g, v); };
  if (own) for (const b of own.blocks) add(b.id, { gid: b.id, ns: "", id: b.id, kind: b.kind, block: b }, b.at);
  for (const [ns, s] of spaces) for (const b of s.model.blocks) add(gid(ns, b.id), { gid: gid(ns, b.id), ns, id: b.id, kind: b.kind, block: b }, `${s.at} ${b.at}`);

  // ── links, in global ids ──
  const links = [];
  const toGlobal = (ns, l) => ({ from: gid(ns, l.from), to: l.ns ? l.block : gid(ns, l.block), ...(l.a !== undefined ? { a: l.a, b: l.b } : {}), ...(l.chip ? { chip: true } : {}), label: l.label ?? "", origin: l.origin ?? "inline", via: ns ? `${spaces.get(ns).at} ${l.via}` : l.via });
  if (own) for (const l of own.links) links.push(toGlobal("", l));
  for (const [ns, s] of spaces) for (const l of s.model.links) links.push(toGlobal(ns, l));

  // ── canvases: id, title, placements (one per block on a canvas) ──
  const canvases = [], cids = new Map();
  if (!Array.isArray(raw.canvases)) err("canvases", "must be a list (it may be empty)");
  (Array.isArray(raw.canvases) ? raw.canvases : []).forEach((c, i) => {
    const w = `canvases[${i}]${isObj(c) && c.id ? ` (${c.id})` : ""}`;
    if (!isObj(c)) return err(w, "must be an object");
    unknown(w, c, ["id", "title", "placements"]);
    if (typeof c.id !== "string" || !KEY_RE.test(c.id)) err(w, `canvas id must match ${KEY_RE}`);
    else if (cids.has(c.id)) err(w, `duplicate canvas id, first at ${cids.get(c.id)}`);
    else cids.set(c.id, w);
    if (typeof c.title !== "string" || !c.title.trim()) err(w, "a canvas needs a name");
    const placements = [], onCanvas = new Map();
    if (c.placements !== undefined && !Array.isArray(c.placements)) err(`${w}.placements`, "must be a list");
    (Array.isArray(c.placements) ? c.placements : []).forEach((p, k) => {
      const wp = `${w}.placements[${k}]`;
      const pl = typeof p === "string" ? { block: p } : p;
      if (!isObj(pl)) return err(wp, `must be "ns/C1" or { "block": "ns/C1", "x": 0, "y": 0 }`);
      unknown(wp, pl, ["block", "x", "y"]);
      if (typeof pl.block !== "string" || !blocks.has(pl.block)) return err(wp, `${JSON.stringify(pl.block)} is not a block of this project${typeof pl.block === "string" && !pl.block.includes("/") && [...spaces.keys()].some(ns => blocks.has(gid(ns, pl.block))) ? ` (did you mean ${[...spaces.keys()].filter(ns => blocks.has(gid(ns, pl.block))).map(ns => gid(ns, pl.block)).join(" or ")}?)` : ""}`);
      if (onCanvas.has(pl.block)) return err(wp, `${pl.block} is already placed on this canvas at ${onCanvas.get(pl.block)}; one placement per block per canvas`);
      const hasX = pl.x !== undefined, hasY = pl.y !== undefined;
      if (hasX !== hasY || (hasX && !(Number.isFinite(pl.x) && Number.isFinite(pl.y)))) return err(wp, `give both "x" and "y" as numbers, or neither (then the page places the block)`);
      onCanvas.set(pl.block, wp);
      placements.push({ block: pl.block, ...(hasX ? { x: pl.x, y: pl.y } : {}) });
    });
    canvases.push({ id: c.id, title: c.title, placements, at: w });
  });

  if (errors.length) return { model: null, errors, warnings };
  const model = {
    format: PROJECT_MODEL, project: { id: raw.id, title: raw.title }, file, baseDir,
    own, namespaces: Object.fromEntries([...spaces].map(([ns, s]) => [ns, { review: s.model.review.id, file: s.file, model: s.model }])),
    blocks: [...blocks.values()], links, canvases,
  };
  // "partial" is truthy, so it has to be told apart from resolve:true before the strict branch.
  if (opts.resolve === "partial") {
    const e = resolveProject(model, { partial: true });
    if (e.length) return { model: null, errors: e, warnings };
  } else if (opts.resolve) {
    const e = resolveProject(model);
    if (e.length) return { model: null, errors: e, warnings };
  }
  return { model, errors: [], warnings };
}

/**
 * Read every namespace's code (git) and check that every link, also across namespaces, names shown lines.
 * @param {{ partial?: boolean }} [opts]  forwarded to resolveModel. A link into an unresolved block is skipped.
 */
export function resolveProject(model, opts = {}) {
  const errors = [];
  for (const [ns, s] of Object.entries(model.namespaces)) for (const e of resolveModel(s.model, opts).errors) errors.push(`${ns}: ${e}`);
  if (model.own) for (const e of resolveModel(model.own, opts).errors) errors.push(e);
  if (errors.length) return errors;
  const byGid = new Map(model.blocks.map(b => [b.gid, b.block]));
  for (const l of model.links) {
    if (l.a === undefined || !l.to.includes("/") || l.from.includes("/")) continue;   // in-namespace lines were checked above
    const t = byGid.get(l.to);
    if (t?.unresolved) continue;
    const res = resolveRange(asReference({ block: l.to, a: l.a, b: l.b }), indexRows(l.to, "lines", rowsOfLines(t.segments)));
    const miss = !res.ok && res.reason === "missing" ? res.missing : [];
    if (miss.length) errors.push(`${l.via}: ${formatWritten({ block: l.to, a: l.a, b: l.b })} — line${miss.length > 1 ? "s" : ""} ${miss.join(", ")} not shown in ${l.to}`);
  }
  return errors;
}

/**
 * The old workspace (canvas-workspace/1) as projects: each review it names is imported once (namespace = review
 * id), and each canvas places all blocks of its review, with no geometry (the review's own layout applies).
 */
export function projectsFromWorkspace(wsRaw, wsDir) {
  return wsRaw.projects.map(p => {
    const reviews = new Map();
    for (const c of p.canvases) {
      let f = resolve(wsDir, c.review);
      try { if (statSync(f).isDirectory()) f = join(f, "review.json"); } catch {}
      if (!reviews.has(f)) reviews.set(f, JSON.parse(readFileSync(f, "utf8")).id);
    }
    return {
      format: PROJECT_FORMAT, id: p.id, title: p.title ?? p.id,
      imports: [...reviews].map(([f, id]) => ({ review: f, as: id })),
      canvases: p.canvases.map(c => {
        let f = resolve(wsDir, c.review);
        try { if (statSync(f).isDirectory()) f = join(f, "review.json"); } catch {}
        const ns = reviews.get(f), r = JSON.parse(readFileSync(f, "utf8"));
        return { id: c.id, title: c.title ?? c.id, placements: r.blocks.map(b => gid(ns, b.id)) };
      }),
    };
  });
}

export { parseRef };

/**
 * The data a project canvas page reads: every block of the project with its global id, so any block can be
 * placed on any canvas. Bodies of imported reviews have their local refs rewritten to global ids
 * (data-ref="C1:8" → "money/C1:8"), and authors of a namespace become "<ns>-<key>" so two reviews' colours
 * never collide. Call after resolveProject. Returns { data, errors, warnings }.
 */
export async function projectPageData(model) {
  const { pageData, pageLinks } = await import("./render.mjs");
  const errors = [], warnings = [], blocks = [], authors = [];
  // A chip's label names its namespace too: in a project, "C1 · 8–9" could be read as the project's own C1.
  const localize = (ns, html) => qualifyMarkup(html, ns);
  const parts = [["", model.own], ...Object.entries(model.namespaces).map(([ns, s]) => [ns, s.model])].filter(([, m]) => m);
  for (const [ns, m] of parts) {
    const p = pageData(m);
    errors.push(...p.errors.map(e => (ns ? `${ns}: ` : "") + e)); warnings.push(...p.warnings);
    const ak = k => (ns ? `${ns}-${k}` : k);
    for (const a of p.data.authors) authors.push({ ...a, key: ak(a.key), legend: a.legend || a.name });
    for (const b of p.data.blocks) {
      const o = { ...b, id: gid(ns, b.id), ns, local: b.id };
      if (ns && o.provenance) o.provenance = { ...o.provenance, namespace: ns };
      if (o.author) o.author = ak(o.author);
      if (o.html) o.html = localize(ns, o.html);
      if (o.group) delete o.group;                      // groups belong to a review's own layout
      blocks.push(o);
    }
  }
  const data = {
    review: { id: model.project.id, title: model.project.title, storageKey: `project:${model.project.id}` },
    project: { id: model.project.id, title: model.project.title,
      canvases: model.canvases.map(c => ({ id: c.id, title: c.title, placements: c.placements })) },
    commitLine: "", head: "", authors, groups: {}, blocks, links: pageLinks(model.links), tours: [], layout: null, arrange: null,
  };
  return { data, errors, warnings };
}
