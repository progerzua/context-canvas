// A workspace: projects, each with named canvases, each canvas showing one review. Load and check the
// description (workspace.json, format canvas-workspace/1), build every review it names once, and render the
// start page (core/workspace.html) that lists projects and canvases and shows the chosen canvas in a frame.
import { readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReview, writeOut } from "./build.mjs";

export const WS_FORMAT = "canvas-workspace/1";
const KEY_RE = /^[a-z][a-z0-9_-]*$/;
const CORE = join(dirname(fileURLToPath(import.meta.url)), "..");
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

/** Check a workspace description. Returns { ws, errors } with review paths resolved. */
export function loadWorkspace(file) {
  const errors = [], err = (w, m) => errors.push(`${w}: ${m}`);
  let raw;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e) { return { ws: null, errors: [`${file}: ${e.message}`] }; }
  const base = dirname(file);
  const unknown = (w, o, allowed) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) err(w, `unknown field "${k}"`); };
  if (!isObj(raw)) return { ws: null, errors: [`${file}: must be a JSON object`] };
  unknown("(top)", raw, ["format", "id", "title", "projects"]);
  if (raw.format !== WS_FORMAT) err("format", `expected "${WS_FORMAT}"`);
  if (typeof raw.id !== "string" || !KEY_RE.test(raw.id)) err("id", `workspace id must match ${KEY_RE} (it keys the stored selection and views)`);
  if (!Array.isArray(raw.projects) || !raw.projects.length) err("projects", "must be a non-empty array");
  const pids = new Map(), cids = new Map(), projects = [];
  (Array.isArray(raw.projects) ? raw.projects : []).forEach((p, i) => {
    const w = `projects[${i}]${isObj(p) && p.id ? ` (${p.id})` : ""}`;
    if (!isObj(p)) return err(w, "must be an object");
    unknown(w, p, ["id", "title", "subtitle", "canvases"]);
    if (typeof p.id !== "string" || !KEY_RE.test(p.id)) err(w, `project id must match ${KEY_RE}`);
    else if (pids.has(p.id)) err(w, `duplicate project id, first at ${pids.get(p.id)}`);
    else pids.set(p.id, w);
    if (!Array.isArray(p.canvases) || !p.canvases.length) return err(`${w}.canvases`, "must be a non-empty array");
    const canvases = [];
    p.canvases.forEach((c, k) => {
      const wc = `${w}.canvases[${k}]${isObj(c) && c.id ? ` (${c.id})` : ""}`;
      if (!isObj(c)) return err(wc, "must be an object");
      unknown(wc, c, ["id", "title", "review"]);
      // Canvas ids are unique across the whole workspace: a canvas's stored view is keyed by it.
      if (typeof c.id !== "string" || !KEY_RE.test(c.id)) err(wc, `canvas id must match ${KEY_RE}`);
      else if (cids.has(c.id)) err(wc, `duplicate canvas id, first at ${cids.get(c.id)} (canvas ids are unique in the workspace)`);
      else cids.set(c.id, wc);
      if (typeof c.review !== "string") return err(wc, `"review" (a review folder or review.json) is required`);
      let r = resolve(base, c.review);
      try { if (statSync(r).isDirectory()) r = join(r, "review.json"); statSync(r); }
      catch { return err(`${wc}.review`, `not found: ${r}`); }
      canvases.push({ id: c.id, title: c.title ?? c.id, review: r, at: wc });
    });
    projects.push({ id: p.id, title: p.title ?? p.id, subtitle: p.subtitle ?? "", canvases, at: w });
  });
  return { ws: errors.length ? null : { id: raw.id, title: raw.title ?? raw.id, projects, file }, errors };
}

/**
 * Build a workspace into `out`: every review once into out/reviews/<review id>/, and out/index.html.
 * Returns { errors, index, reviews }.
 */
export function buildWorkspace(file, out) {
  const { ws, errors } = loadWorkspace(file);
  if (errors.length) return { errors };
  const built = new Map();                       // review.json path -> { id, page (relative to out) }
  const errs = [];
  for (const p of ws.projects) for (const c of p.canvases) {
    if (built.has(c.review)) continue;
    const r = buildReview(c.review);
    if (r.errors.length) { errs.push(...r.errors.map(e => `${c.at} → ${relative(dirname(file), c.review)}: ${e}`)); built.set(c.review, null); continue; }
    const dir = join(out, "reviews", r.model.review.id);
    writeOut(r, dir);
    built.set(c.review, { id: r.model.review.id, title: r.model.review.title, page: `reviews/${r.model.review.id}/index.html` });
  }
  if (errs.length) return { errors: errs };
  // The same review id from two different files would share a folder: refuse that.
  const byId = new Map();
  for (const [path, b] of built) { if (byId.has(b.id) && byId.get(b.id) !== path) errs.push(`two review files have the same review id "${b.id}": ${byId.get(b.id)} and ${path}`); byId.set(b.id, path); }
  if (errs.length) return { errors: errs };
  const data = {
    id: ws.id, title: ws.title, storageKey: `canvas-ws:${ws.id}`,
    projects: ws.projects.map(p => ({ id: p.id, title: p.title, subtitle: p.subtitle,
      canvases: p.canvases.map(c => ({ id: c.id, title: c.title, review: built.get(c.review).id, reviewTitle: built.get(c.review).title, page: built.get(c.review).page })) })),
  };
  const shell = readFileSync(join(CORE, "workspace.html"), "utf8")
    .replace("__TITLE__", () => data.title.replace(/&/g, "&amp;").replace(/</g, "&lt;"))
    .replace("/*__WS__*/null", () => JSON.stringify(data).replace(/</g, "\\u003c"));
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "index.html"), shell);
  return { errors: [], index: join(out, "index.html"), data, reviews: [...built.values()] };
}
