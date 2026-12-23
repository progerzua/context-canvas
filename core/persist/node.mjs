// Node binding of the disk adapter (core/persist/src/disk.ts): the real file system and the real project loader.
//   import { openProjects } from "./core/persist/node.mjs"; const store = openProjects("/path/to/projects");
import fs from "node:fs";
import { createHash } from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { gid, loadProject } from "../lib/project.mjs";
import { resolveModel } from "../lib/source.mjs";
import { openDiskStore } from "./dist/disk.js";
import { normalizeProvenance } from "../state/dist/reading.js";

const missing = e => e && e.code === "ENOENT";

/** FsOps over node:fs. writeFile creates a new file, writes it and fsyncs it before returning. */
export const nodeFs = {
  readText(p) {
    try { return fs.readFileSync(p, "utf8"); } catch (e) { if (missing(e)) return null; throw e; }
  },
  list(p) {
    try { return fs.readdirSync(p, { withFileTypes: true }).map(e => ({ name: e.name, dir: e.isDirectory() })); }
    catch (e) { if (missing(e) || e.code === "ENOTDIR") return null; throw e; }
  },
  writeFile(p, text) {
    const fd = fs.openSync(p, "wx");
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  },
  writeBytes(p, bytes) {
    const fd = fs.openSync(p, "wx");
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  },
  rename(from, to) { fs.renameSync(from, to); },
  mkdir(p) { fs.mkdirSync(p, { recursive: true }); },
  remove(p) { fs.rmSync(p, { recursive: true, force: true }); },
  syncDir(p) {
    let fd;
    try { fd = fs.openSync(p, "r"); fs.fsyncSync(fd); } catch { /* not every platform can fsync a folder */ }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  },
};

/** The project loader as the adapter needs it: the description is checked, code is not read from git. */
export const loadProjectLite = file => loadProject(file, { resolve: false });

/**
 * The lines every block of a project shows, by global id: the code of each review (and of the project's own blocks)
 * is read from git or its folder. A block whose code cannot be read gets no lines (text blocks and snapshots keep the
 * lines their description holds), so a tour cannot name its lines until it can be read. Never throws for bad code.
 */
export function linesOfProject(file) {
  const { model } = loadProject(file, { resolve: false });
  if (!model) return {};
  const out = {};
  const parts = [["", model.own], ...Object.entries(model.namespaces).map(([ns, s]) => [ns, s.model])].filter(([, m]) => m);
  for (const [ns, m] of parts) {
    // Errors are not needed here: a block whose code was read has its segments, one whose code was not has none.
    try { resolveModel(m); } catch { /* the blocks read before the failure keep their lines */ }
    for (const b of m.blocks) if (Array.isArray(b.segments)) out[gid(ns, b.id)] = b.segments.flatMap(s => s.lines.map(l => l.n));
  }
  return out;
}

/**
 * What the lines of a project depend on: its project.json, the description of every review it imports, and the
 * commits its git sources' head and base resolve to now (one git call per repository; a branch that moves changes
 * the key). volatile: a plain folder source (files that change with no commit), or a ref that cannot be resolved:
 * such lines are never cached.
 */
export function linesKeyOfProject(file) {
  const text = fs.readFileSync(file, "utf8");
  const { model } = loadProject(file, { resolve: false });
  if (!model) return { key: createHash("sha256").update(text).digest("hex"), volatile: true };
  const parts = [model.own, ...Object.values(model.namespaces).map(s => s.model)].filter(Boolean);
  const reviews = Object.values(model.namespaces).map(s => [s.file, fs.readFileSync(s.file, "utf8")]);
  let volatile = false;
  const refs = new Map();                                     // repo -> Set of refs
  for (const m of parts) for (const s of Object.values(m.sources)) {
    if (s.type !== "git") { volatile = true; continue; }
    const set = refs.get(s.repo) ?? new Set();
    for (const r of [s.head, s.base]) if (r) set.add(r);
    refs.set(s.repo, set);
  }
  const commits = [];
  for (const [repo, set] of refs) {
    const list = [...set].sort();
    try { commits.push([repo, list, execFileSync("git", ["-C", repo, "rev-parse", ...list.map(r => `${r}^{commit}`)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()]); }
    catch { volatile = true; commits.push([repo, list, null]); }
  }
  return { key: createHash("sha256").update(JSON.stringify([text, reviews, commits])).digest("hex"), volatile };
}

// ---------- the origin of blocks (core/state/reading.ts), for GET /api/collection ----------

const SHA40 = /^[0-9a-f]{40}$/;
const stampOf = f => { try { const st = fs.statSync(f); return [st.ino, st.size, st.mtimeMs]; } catch { return null; } };

/** The git folder of a repository (a work tree's .git folder, or a bare repository); null when it is neither. */
function gitDirOf(repo) {
  const d = join(repo, ".git");
  try { if (fs.statSync(d).isDirectory()) return d; } catch { /* not a work tree with a .git folder */ }
  try { if (fs.statSync(join(repo, "HEAD")).isFile() && fs.statSync(join(repo, "refs")).isDirectory()) return repo; } catch { /* not bare */ }
  return null;
}

/**
 * What the commits of these refs depend on, read from the file system only: the files a ref may live in (loose,
 * packed, symbolic HEAD followed). Git rewrites a ref by renaming a new file over it, so any move changes this.
 * null: it cannot be told without git (a .git file, reftable, a ref expression like main~1); then git is asked.
 */
export function refsSignature(repo, refs) {
  const dir = gitDirOf(repo);
  if (!dir || fs.existsSync(join(dir, "reftable"))) return null;
  const out = [stampOf(join(dir, "packed-refs"))];
  const follow = (f, depth) => {
    const st = stampOf(f);
    out.push([f.slice(dir.length), st]);
    if (!st || depth > 3 || st[1] > 512) return;
    const t = fs.readFileSync(f, "utf8").trim();
    if (t.startsWith("ref: ")) follow(join(dir, t.slice(5)), depth + 1);
  };
  for (const r of refs) {
    if (SHA40.test(r)) continue;
    if (!/^[A-Za-z0-9][\w./-]*$/.test(r) || r.includes("..") || r.endsWith(".lock")) return null;
    for (const c of [r, `refs/${r}`, `refs/tags/${r}`, `refs/heads/${r}`, `refs/remotes/${r}`, `refs/remotes/${r}/HEAD`]) follow(join(dir, c), 0);
  }
  return JSON.stringify(out);
}

const revParseOnce = (repo, list) => new Promise(ok => {
  execFile("git", ["-C", repo, "rev-parse", ...list.map(r => `${r}^{commit}`)], { encoding: "utf8" }, (e, out) => ok(e ? null : String(out).trim().split("\n").map(x => x.trim())));
});
/** The commit of each ref, null for one that does not resolve: one git call, or one per ref when a ref fails. */
const revParseAsync = async (repo, list) => {
  const all = await revParseOnce(repo, list);
  if (all && all.length === list.length) return all;
  if (list.length === 1) return [null];
  return Promise.all(list.map(async r => (await revParseOnce(repo, [r]))?.[0] ?? null));
};

/**
 * Read the origin of every block of a project, by global id (normalizeProvenance): a git block gets the full SHA its
 * head resolves to now, never read from its code. Git runs asynchronously, so the server is not held while it does.
 * The answer is kept per project.json by a key that needs no git (the texts of project.json and of its reviews, and
 * refsSignature of each repository); when the key cannot be told without git, or a ref did not resolve, nothing is
 * kept and git is asked each time. A head that does not resolve gives an error entry, never a guess.
 * One ref that does not resolve leaves the others of its repository resolved.
 * opts.revParse(repo, refs) → Promise<(string | null)[] | null> replaces git (tests count its calls).
 */
export function createProvenanceReader(opts = {}) {
  const revParse = opts.revParse ?? revParseAsync;
  const kept = new Map();                                     // project.json -> { key, provenance }
  return async function read(file) {
    const text = fs.readFileSync(file, "utf8");
    const loaded = loadProject(file, { resolve: false });
    const model = loaded.model;
    if (!model) return { model: null, errors: loaded.errors, provenance: new Map() };
    const parts = [model.own, ...Object.values(model.namespaces).map(s => s.model)].filter(Boolean);
    const reviews = Object.values(model.namespaces).map(s => [s.file, fs.readFileSync(s.file, "utf8")]);
    const refs = new Map();                                   // repo -> Set of head refs
    for (const m of parts) for (const s of Object.values(m.sources)) {
      if (s.type !== "git") continue;                        // a folder has no revision: nothing to resolve
      const set = refs.get(s.repo) ?? new Set();
      set.add(s.head);
      refs.set(s.repo, set);
    }
    const lists = [...refs].map(([repo, set]) => [repo, [...set].sort()]);
    const sigs = lists.map(([repo, list]) => [repo, list, refsSignature(repo, list)]);
    let volatile = sigs.some(x => x[2] === null);
    const key = createHash("sha256").update(JSON.stringify([text, reviews, sigs])).digest("hex");
    const before = kept.get(file);
    if (!volatile && before && before.key === key) return { model, provenance: before.provenance };
    const shas = new Map();
    await Promise.all(lists.map(async ([repo, list]) => {
      const out = await revParse(repo, list);
      if (!out || out.length !== list.length) { volatile = true; return; }
      list.forEach((r, i) => { if (out[i]) shas.set(`${repo}\0${r}`, out[i]); else volatile = true; });
    }));
    const provenance = new Map();
    for (const b of model.blocks) {
      const o = b.block.origin;
      const headSha = o && o.type === "git" ? shas.get(`${o.repo}\0${o.headRef}`) ?? null : null;
      provenance.set(b.gid, normalizeProvenance({ ns: b.ns, origin: o, headSha }));
    }
    if (volatile) kept.delete(file); else kept.set(file, { key, provenance });
    return { model, provenance };
  };
}

/** Lines on demand: read for a project only when a command names lines, kept while its key is the same. */
export const lineSource = { key: linesKeyOfProject, read: linesOfProject };

/** Open a folder of projects with the real file system. opts.fs can wrap nodeFs (tests inject failures). */
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

export function openProjects(root, opts = {}) {
  return openDiskStore(resolve(root), { fs: nodeFs, loadProject: loadProjectLite, lines: lineSource, hash: sha256, ...opts });
}
