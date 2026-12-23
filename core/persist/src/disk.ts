// The disk adapter: a folder of Projects is the store. Commands run through the core/state kernel (commit), and a
// command is answered only after its one atomic write landed. The file system comes in through FsOps, so this module
// has no I/O of its own and tests can fail any step.
//
// One command = one atomic step on disk, and the answer of its id travels in that same step:
// - a canvas change (and canvas.create) rewrites canvases/<id>.json, its "done" included (temp file + rename);
// - project.create builds the whole project folder under a temp name and renames it into place;
// - a refusal is recorded in the project's .store.json, or in the root .store.json when there is no such project.
// So there is no moment between two writes where the data and the record of its id disagree. After a crash only
// temp entries (".tmp-*") can be left; they are never read and are removed on open.
import {
  DONE_LIMIT,
  canvasKey,
  commit as kernelCommit,
  own,
  slug,
  snapshot,
  validateCommand,
  type CanvasSnapshot,
  type CanvasState,
  type Catalog,
  type Command,
  type Result,
  type StoreState,
} from "../../state/dist/commands.js";
import {
  decodeCanvasFile,
  decodeStoreFile,
  encodeCanvasFile,
  encodeNewProject,
  encodeStoreFile,
  isKey,
  type ImportRefusal,
  type ImportResult,
  type StoredDone,
  type StoredImport,
} from "./format.js";
import { blockFile, checkImport, decodeMarker, encodeMarker, freeBlockId, withImportedBlock, type ImportRequest } from "./blocks.js";

/** The file system, as the adapter needs it. Paths are absolute, "/"-separated. */
export interface FsOps {
  /** File text, or null if there is no such file. */
  readText(path: string): string | null;
  /** Entries of a folder, or null if there is no such folder. */
  list(path: string): { name: string; dir: boolean }[] | null;
  /** Create a new file with this text and flush it to disk (fails if it exists). */
  writeFile(path: string, text: string): void;
  /** The same for bytes. */
  writeBytes(path: string, bytes: Uint8Array): void;
  rename(from: string, to: string): void;
  /** Create a folder and its parents (no error if it exists). */
  mkdir(path: string): void;
  /** Remove a file or a folder tree; a missing one is fine. */
  remove(path: string): void;
  /** Flush a folder's entries (after a rename), best effort. */
  syncDir(path: string): void;
}

/** What the adapter needs from core/lib/project.mjs loadProject (injected: that module is plain JavaScript). */
export interface ProjectModelLite {
  project: { id: string; title: string };
  blocks: readonly { gid: string }[];
  canvases: readonly { id: string; title: string; placements: readonly { block: string; x?: number; y?: number }[] }[];
}
export type LoadProject = (projectJson: string) => { model: ProjectModelLite | null; errors: string[] };

/**
 * The lines each block of a project shows, read only when a command needs them (a tour step with a range): a load or
 * a reload never reads code.
 * - key: what the lines depend on, as far as it can be told cheaply; volatile: the code can change without the key
 *   changing (a plain folder, a ref that cannot be resolved), so such lines are never kept: read for every command.
 * - read: the lines by block id; a block left out has none (its code cannot be read), so a new range on it is bad-lines.
 */
export interface LineSource {
  key(projectJson: string): { key: string; volatile: boolean };
  read(projectJson: string): Record<string, number[]>;
}

export interface DiskStoreOptions {
  fs: FsOps;
  loadProject: LoadProject;
  /** A unique part of temp names (tests make it predictable). */
  tmpTag?: () => string;
  /** Where the lines of a project's blocks come from (for the ranges of tour steps). Without it no block has lines. */
  lines?: LineSource;
  /** A content hash (sha-256 hex in Node), for the fingerprint of an import. */
  hash?: (bytes: Uint8Array) => string;
}

export interface Outcome { result: Result; snapshot: CanvasSnapshot | null }

export interface DiskStore {
  readonly root: string;
  /** Projects that could not be opened, each with its reasons. They are left untouched on disk. */
  readonly problems: readonly string[];
  getState(): StoreState;
  getCatalog(): Catalog;
  getSnapshot(project: string, canvas: string): CanvasSnapshot | null;
  /** Validate, apply and write one command. The answer comes after the write; a failed write is a "storage" refusal. */
  commit(raw: unknown): Outcome;
  /**
   * Import an agent's material as a block (create, or update an imported one). The answer counts only once the block
   * is in the catalog; a retry of the same id finishes an import a crash left half done.
   */
  importBlock(raw: unknown): ImportResult;
}

/** project.create on disk always starts an empty project with blocks of its own: it names this set. */
export const NEW_PROJECT_SET = "new";
export const TMP_PREFIX = ".tmp-";

type Home = { kind: "canvas"; project: string; canvas: string } | { kind: "project"; project: string } | { kind: "root" };
interface Meta { seq: number; home: Home }

const homeId = (h: Home): string => (h.kind === "canvas" ? `c:${h.project}~${h.canvas}` : h.kind === "project" ? `p:${h.project}` : "r");
const splitKey = (key: string): [string, string] => {
  const i = key.indexOf("~");
  return [key.slice(0, i), key.slice(i + 1)];
};

/** Does project.json already name this copy (its marker's title and entry) as the block? */
function replacementInEffect(projectText: string, id: string, marker: { title: string; entry: string } | null): boolean {
  if (!marker) return false;
  try {
    const raw: unknown = JSON.parse(projectText);
    const blocks = raw !== null && typeof raw === "object" ? (raw as { blocks?: unknown }).blocks : undefined;
    if (!Array.isArray(blocks)) return false;
    const b = blocks.find(x => x !== null && typeof x === "object" && (x as { id?: unknown }).id === id) as { title?: unknown; file?: unknown } | undefined;
    return !!b && b.title === marker.title && b.file === `blocks/${id}/${marker.entry}`;
  } catch { return false; }
}

export function openDiskStore(rootPath: string, opts: DiskStoreOptions): DiskStore {
  const fs = opts.fs;
  const root = rootPath.replace(/\/+$/, "");
  let tmpCount = 0;
  const tmpTag = opts.tmpTag ?? (() => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${++tmpCount}`);
  let problems: string[] = [];

  const projectDir = (p: string) => `${root}/${p}`;
  const canvasFile = (p: string, c: string) => `${root}/${p}/canvases/${c}.json`;
  const projectStore = (p: string) => `${root}/${p}/.store.json`;
  const rootStore = `${root}/.store.json`;

  const clearTemps = (dir: string): void => {
    for (const e of fs.list(dir) ?? []) if (e.name.startsWith(TMP_PREFIX)) fs.remove(`${dir}/${e.name}`);
  };
  /**
   * blocks/: temp copies go; a previous copy set aside for a replacement (".old-<id>-…") comes back if the crash
   * came before the new one took its place, else it goes. So the block stays readable whatever the moment.
   */
  const settleBlocks = (dir: string, projectText: string): void => {
    const entries = fs.list(dir) ?? [];
    for (const e of entries) {
      if (e.name.startsWith(TMP_PREFIX)) { fs.remove(`${dir}/${e.name}`); continue; }
      const m = /^\.old-([A-Z]\d{1,6})-/.exec(e.name);
      if (!m) continue;
      const id = m[1] as string;
      const old = `${dir}/${e.name}`, target = `${dir}/${id}`;
      if (!(fs.list(dir) ?? []).some(x => x.name === id)) { fs.rename(old, target); continue; }
      // Both copies are there: the replacement stands only if project.json already names it (step 4 landed).
      // Otherwise the previous copy comes back, and a retry of the import publishes the new one again.
      if (replacementInEffect(projectText, id, decodeMarker(fs.readText(`${target}/.import.json`)))) fs.remove(old);
      else {
        const undo = `${dir}/${TMP_PREFIX}undo-${tmpTag()}-${id}`;
        fs.rename(target, undo);
        fs.rename(old, target);
        fs.remove(undo);
      }
    }
  };

  // ── open (and re-open after a write that may have half-landed) ──
  interface Loaded { problems: string[]; metas: Map<string, Meta>; canvasOrder: Map<string, number | null>; projectOrder: Map<string, number | null>; nextSeq: number; state: StoreState; catalog: Catalog; imports: Map<string, StoredImport[]>; known: Map<string, string | null> }
  const load = (): Loaded => {
    clearTemps(root);
    const metas = new Map<string, Meta>();
  const problems: string[] = [];
    const loadedDone: (StoredDone & { home: Home })[] = [];
    const canvasOrder = new Map<string, number | null>();
    const projectOrder = new Map<string, number | null>();
    const projects: { id: string; title: string; canvases: string[]; order: number | null }[] = [];
    const canvases: Record<string, CanvasState> = {};
    const sets: Record<string, string[]> = { [NEW_PROJECT_SET]: [] };
    const imports = new Map<string, StoredImport[]>();
    // Every file the server may write, as it read it (null: absent). A write first checks the disk still says this.
    const known = new Map<string, string | null>();
    let maxSeq = -1;

    const rootText = fs.readText(rootStore);
    known.set(rootStore, rootText);
    if (rootText !== null) {
      const d = decodeStoreFile(rootText, rootStore);
      if (d.ok) for (const x of d.value.done) loadedDone.push({ ...x, home: { kind: "root" } });
      else problems.push(...d.errors);
    }

    const dirs = (fs.list(root) ?? []).filter(e => e.dir && !e.name.startsWith(".")).map(e => e.name).sort();
    for (const name of dirs) {
      const where = projectDir(name);
      if (!isKey(name)) { problems.push(`${where}: a project folder name must be a project id`); continue; }
      const pj = `${where}/project.json`;
      const pjText = fs.readText(pj);
      if (pjText === null) { problems.push(`${where}: no project.json`); continue; }
      settleBlocks(`${where}/blocks`, pjText);
      const { model, errors } = opts.loadProject(pj);
      if (!model) { problems.push(...errors.map(e => `${pj}: ${e}`)); continue; }
      if (model.project.id !== name) { problems.push(`${pj}: id "${model.project.id}" differs from the folder name "${name}"`); continue; }

      clearTemps(where);
      clearTemps(`${where}/canvases`);
      const errs: string[] = [];
      const blocks = new Set(model.blocks.map(b => b.gid));
      const done: (StoredDone & { home: Home })[] = [];
      let order: number | null = null;
      const st = fs.readText(projectStore(name));
      const seen = new Map<string, string | null>([[pj, pjText], [projectStore(name), st]]);
      if (st !== null) {
        const d = decodeStoreFile(st, projectStore(name));
        if (d.ok) {
          order = d.value.order;
          for (const x of d.value.done) done.push({ ...x, home: { kind: "project", project: name } });
          imports.set(name, d.value.imports);
          for (const x of d.value.imports) maxSeq = Math.max(maxSeq, x.seq);
        }
        else errs.push(...d.errors);
      }
      // Inline canvases are the starting state; a canvas file of the same id replaces one entirely.
      const files = new Map<string, { state: CanvasState; order: number | null }>();
      for (const e of fs.list(`${where}/canvases`) ?? []) {
        if (e.dir || e.name.startsWith(".") || !e.name.endsWith(".json")) continue;
        const id = e.name.slice(0, -5);
        const path = `${where}/canvases/${e.name}`;
        if (!isKey(id)) { errs.push(`${path}: a canvas file name must be a canvas id`); continue; }
        const text = fs.readText(path);
        seen.set(path, text);
        const d = decodeCanvasFile(text ?? "", path, id, blocks);
        if (!d.ok) { errs.push(...d.errors); continue; }
        files.set(id, { state: d.value.state, order: d.value.order });
        for (const x of d.value.done) done.push({ ...x, home: { kind: "canvas", project: name, canvas: id } });
      }
      if (errs.length) { problems.push(...errs); continue; }
      for (const [k, v] of seen) known.set(k, v);
      for (const c of model.canvases) if (!known.has(canvasFile(name, c.id))) known.set(canvasFile(name, c.id), null);

      const ids: string[] = [];
      for (const c of model.canvases) {
        ids.push(c.id);
        const f = files.get(c.id);
        canvases[canvasKey(name, c.id)] = f ? f.state : {
          rev: 0, title: c.title, pins: [], remembered: {}, imported: false, tours: [],
          placements: Object.fromEntries(c.placements.map(p => [p.block, { manual: p.x !== undefined && p.y !== undefined ? { x: p.x, y: p.y } : null }])),
        };
        canvasOrder.set(canvasKey(name, c.id), f ? f.order : null);
      }
      const extra = [...files].filter(([id]) => !ids.includes(id))
        .sort(([a, x], [b, y]) => (x.order ?? Infinity) - (y.order ?? Infinity) || (a < b ? -1 : 1));
      for (const [id, f] of extra) {
        ids.push(id);
        canvases[canvasKey(name, id)] = f.state;
        canvasOrder.set(canvasKey(name, id), f.order);
      }
      projects.push({ id: name, title: model.project.title, canvases: ids, order });
      projectOrder.set(name, order);
      sets[name] = model.blocks.map(b => b.gid);
      loadedDone.push(...done);
    }
    projects.sort((a, b) => (a.order ?? -1) - (b.order ?? -1) || (a.id < b.id ? -1 : 1));

    // All answered ids, newest DONE_LIMIT, in the order they were answered. A copy of one id in two files keeps the newer.
    const byId = new Map<string, StoredDone & { home: Home }>();
    for (const d of loadedDone) { const was = byId.get(d.id); if (!was || was.seq < d.seq) byId.set(d.id, d); }
    const kept = [...byId.values()].sort((a, b) => a.seq - b.seq).slice(-DONE_LIMIT);
    const nextSeq = loadedDone.reduce((m, d) => Math.max(m, d.seq + 1), maxSeq + 1);
    for (const d of kept) metas.set(d.id, { seq: d.seq, home: d.home });

    const state: StoreState = {
      projects: projects.map(p => ({ id: p.id, title: p.title, set: p.id, canvases: p.canvases })),
      canvases,
      done: Object.fromEntries(kept.map(d => [d.id, { fp: d.fp, result: d.result }])),
      doneOrder: kept.map(d => d.id),
    };
    const catalog: Catalog = { sets };
    return { problems, metas, canvasOrder, projectOrder, nextSeq, state, catalog, imports, known };
  };

  let metas: Map<string, Meta>, canvasOrder: Map<string, number | null>, projectOrder: Map<string, number | null>;
  let nextSeq: number, state: StoreState, catalog: Catalog, imports: Map<string, StoredImport[]>, known: Map<string, string | null>;
  // Lines of projects, read on demand (see linesOfProject below).
  const lineCache = new Map<string, { key: string; lines: Record<string, number[]> }>();
  const reload = (): void => {
    const before: StoreState | undefined = state;
    const l = load();
    ({ problems, metas, canvasOrder, projectOrder, nextSeq, state, catalog, imports, known } = l);
    // A canvas changed on disk by someone else keeps its rev, but pages accept only a newer one: it gets a newer rev,
    // so every open page shows what is really there (the next write stores it).
    if (before) {
      let bumped: Record<string, CanvasState> | null = null;
      for (const [key, c] of Object.entries(state.canvases)) {
        const was = own(before.canvases, key);
        if (was && c.rev <= was.rev && JSON.stringify(snapshot(state, key)) !== JSON.stringify({ ...snapshot(before, key), rev: c.rev })) {
          (bumped ??= { ...state.canvases })[key] = { ...c, rev: was.rev + 1 };
        }
      }
      if (bumped) state = { ...state, canvases: bumped };
    }
  };
  reload();
  /** A write failed somewhere: what is on disk is unknown until it is read again. */
  let stale = false;
  /** The file found changed by someone else at the last write, if that is why it failed. */
  let conflict: string | null = null;

  // ── writing ──
  const writeAtomic = (path: string, text: string): void => {
    // Someone else changed this file since the server read it: their version stays, nothing is written.
    const now = fs.readText(path);
    if (now !== (known.has(path) ? known.get(path) : null)) {
      conflict = path;
      throw new Error(`${path.slice(root.length + 1)} was changed outside the server`);
    }
    const slash = path.lastIndexOf("/");
    const dir = path.slice(0, slash);
    const tmp = `${dir}/${TMP_PREFIX}${tmpTag()}-${path.slice(slash + 1)}`;
    fs.mkdir(dir);
    try {
      fs.writeFile(tmp, text);
      fs.rename(tmp, path);
    } catch (e) {
      try { fs.remove(tmp); } catch { /* the temp name is cleared on the next open */ }
      throw e;
    }
    known.set(path, text);
    fs.syncDir(dir);
  };

  const homeOf = (r: Result, next: StoreState): Home => {
    if (r.ok) {
      if (r.kind === "project.create") return { kind: "project", project: r.project };
      if (r.kind === "canvas.create") return { kind: "canvas", project: r.project, canvas: r.canvas };
      const [p, c] = splitKey(r.canvas);
      return { kind: "canvas", project: p, canvas: c };
    }
    const p = r.canvas !== undefined ? splitKey(r.canvas)[0] : null;
    return p !== null && next.projects.some(q => q.id === p) ? { kind: "project", project: p } : { kind: "root" };
  };

  const doneFor = (h: Home, next: StoreState, m: Map<string, Meta>): StoredDone[] => {
    const id = homeId(h);
    const out: StoredDone[] = [];
    for (const d of next.doneOrder) {
      const meta = m.get(d), e = own(next.done, d);
      if (meta && e && homeId(meta.home) === id) out.push({ id: d, seq: meta.seq, fp: e.fp, result: e.result });
    }
    return out;
  };

  const persist = (next: StoreState): void => {
    const prev = state;
    const m = new Map(metas);
    let seq = nextSeq;
    const homes = new Map<string, Home>();
    for (const id of next.doneOrder) {
      if (m.has(id)) continue;
      const e = own(next.done, id);
      if (!e) continue;
      const home = homeOf(e.result, next);
      m.set(id, { seq: seq++, home });
      homes.set(homeId(home), home);
    }
    for (const [key, c] of Object.entries(next.canvases)) {
      if (own(prev.canvases, key) === c) continue;
      const [p, cv] = splitKey(key);
      const h: Home = { kind: "canvas", project: p, canvas: cv };
      homes.set(homeId(h), h);
    }
    const created = new Map<string, number>();     // new project or canvas -> its creation seq (its order)
    for (const [id, meta] of m) {
      if (metas.has(id)) continue;
      const r = own(next.done, id)?.result;
      if (r?.ok && r.kind === "project.create") created.set(`p:${r.project}`, meta.seq);
      if (r?.ok && r.kind === "canvas.create") created.set(`c:${r.project}~${r.canvas}`, meta.seq);
    }

    for (const h of homes.values()) {
      if (h.kind === "project" && !prev.projects.some(p => p.id === h.project)) {
        const info = next.projects.find(p => p.id === h.project);
        if (!info) throw new Error(`project ${h.project} is missing from the new state`);
        const dir = projectDir(h.project);
        if (fs.list(dir) !== null) throw new Error(`${dir} already exists`);
        // The whole folder is made under a temp name and renamed into place: it appears complete or not at all.
        const tmp = `${root}/${TMP_PREFIX}${tmpTag()}-${h.project}`;
        const pjText = encodeNewProject(info.id, info.title);
        const storeText = encodeStoreFile(created.get(homeId(h)) ?? null, doneFor(h, next, m));
        try {
          fs.mkdir(tmp);
          fs.writeFile(`${tmp}/project.json`, pjText);
          fs.writeFile(`${tmp}/.store.json`, storeText);
          fs.syncDir(tmp);
          fs.rename(tmp, dir);
        } catch (e) {
          try { fs.remove(tmp); } catch { /* cleared on the next open */ }
          throw e;
        }
        known.set(`${dir}/project.json`, pjText);
        known.set(projectStore(h.project), storeText);
        fs.syncDir(root);
      } else if (h.kind === "project") {
        writeAtomic(projectStore(h.project), encodeStoreFile(projectOrder.get(h.project) ?? null, doneFor(h, next, m), imports.get(h.project) ?? []));
      } else if (h.kind === "root") {
        writeAtomic(rootStore, encodeStoreFile(null, doneFor(h, next, m)));
      } else {
        const key = canvasKey(h.project, h.canvas);
        const c = own(next.canvases, key);
        if (!c) throw new Error(`canvas ${key} is missing from the new state`);
        const order = canvasOrder.has(key) ? (canvasOrder.get(key) ?? null) : (created.get(homeId(h)) ?? null);
        writeAtomic(canvasFile(h.project, h.canvas), encodeCanvasFile(h.canvas, c, order, doneFor(h, next, m)));
      }
    }

    // Everything landed: only now does the adapter take the new records as its own.
    for (const [id, meta] of m) metas.set(id, meta);
    for (const id of [...metas.keys()]) if (!own(next.done, id)) metas.delete(id);
    nextSeq = seq;
    for (const [k, order] of created) {
      if (k.startsWith("p:")) projectOrder.set(k.slice(2), order);
      else canvasOrder.set(k.slice(2), order);
    }
  };

  const fresh = (): void => {
    if (!stale) return;
    try { reload(); stale = false; } catch { /* still unreadable: stays stale, commands are refused */ }
  };

  // ---------- lines, on demand ----------
  // Read for one project when a command of it names lines; kept by the source's key (project.json, its reviews and the
  // commits its sources resolve to), so a reload or an import elsewhere costs nothing and a change of this project's
  // description or code is read again. A failure gives no lines (bad-lines); the project and its tours are untouched.
  const linesOfProject = (project: string): Record<string, number[]> => {
    const src = opts.lines;
    if (!src) return {};
    const pj = `${projectDir(project)}/project.json`;
    let k: { key: string; volatile: boolean };
    try { k = src.key(pj); } catch { lineCache.delete(project); return safeRead(src, pj); }
    const hit = lineCache.get(project);
    if (hit && hit.key === k.key) return hit.lines;
    const lines = safeRead(src, pj);
    if (k.volatile) lineCache.delete(project);         // a folder can change with no key change: read it every time
    else lineCache.set(project, { key: k.key, lines });
    return lines;
  };
  const safeRead = (src: LineSource, pj: string): Record<string, number[]> => { try { return src.read(pj); } catch { return {}; } };
  const namesLines = (cmd: Command): boolean =>
    (cmd.kind === "tour.create" && cmd.tour.steps.some(s => s.range !== undefined))
    || (cmd.kind === "tour.step.add" && cmd.step.range !== undefined)
    || (cmd.kind === "tour.step.edit" && !!cmd.set.range);
  /** The catalog for this command: with the lines of its project only when it names lines and is not a retry. */
  const withLines = (cmd: Command): Catalog => {
    if (!namesLines(cmd) || own(state.done, cmd.id) || !("project" in cmd)) return catalog;
    return { ...catalog, lines: { [cmd.project]: linesOfProject(cmd.project) } };
  };

  const commit = (raw: unknown): Outcome => {
    const v = validateCommand(raw);
    const rawObj = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const kind = typeof rawObj.kind === "string" ? rawObj.kind : "unknown";
    const id = typeof rawObj.id === "string" ? rawObj.id : "";
    if (!v.ok) return { result: { ok: false, kind: kind as never, id, reason: "bad-command", message: v.message }, snapshot: null };
    const cmd = v.cmd;
    if (cmd.kind === "project.create" && cmd.set !== NEW_PROJECT_SET) {
      return { result: { ok: false, kind: cmd.kind, id: cmd.id, reason: "bad-command", message: `a project on disk starts empty: "set" must be "${NEW_PROJECT_SET}"` }, snapshot: null };
    }
    fresh();
    if (cmd.kind === "project.create" && !own(state.done, cmd.id)) {
      // The folder the new project would get is taken by one that could not be opened: say so, write nothing.
      const id = slug(cmd.title.trim(), new Set(state.projects.map(p => p.id)));
      if ((fs.list(root) ?? []).some(e => e.name === id)) {
        return { result: { ok: false, kind: cmd.kind, id: cmd.id, reason: "bad-command", message: `the folder ${id} is taken by a project that could not be opened (see the problems list); repair it, or choose another name` }, snapshot: null };
      }
    }
    if (stale) {
      const key = "project" in cmd && "canvas" in cmd ? canvasKey(cmd.project, cmd.canvas) : undefined;
      return { result: { ok: false, kind: cmd.kind, id: cmd.id, reason: "storage", message: "the projects folder cannot be read again after a failed write; nothing was applied", ...(key ? { canvas: key } : {}) }, snapshot: null };
    }
    conflict = null;
    const r = kernelCommit(state, cmd, withLines(cmd), persist);
    if (!r.result.ok && r.result.reason === "storage" && conflict !== null) {
      // An explicit conflict: the outside version is kept and read again; the command is not applied, nothing is
      // recorded, and the same id can be sent again against what is there now.
      const file = (conflict as string).slice(root.length + 1);
      conflict = null;
      stale = true;
      fresh();
      const key = "project" in cmd && "canvas" in cmd ? canvasKey(cmd.project, cmd.canvas) : null;
      const snap = key ? snapshot(state, key) : null;
      return { result: { ok: false, kind: cmd.kind, id: cmd.id, reason: "stale", message: `${file} was changed outside the server; it was read again and nothing was written`,
        current: { conflict: "external", file }, ...(key ? { canvas: key } : {}), ...(snap ? { rev: snap.rev } : {}) }, snapshot: snap };
    }
    if (!r.result.ok && r.result.reason === "storage") {
      // Part of the step may have landed (say the rename did, the folder flush did not). The memory may now be
      // behind the disk: read the disk again, so the next command starts from what is really there and never
      // overwrites a change that was written. A retry of this id then gets the answer recorded on disk, if any.
      stale = true;
      fresh();
      const key = "project" in cmd && "canvas" in cmd ? canvasKey(cmd.project, cmd.canvas) : null;
      return { result: r.result, snapshot: key ? snapshot(state, key) : null };
    }
    state = r.state;
    // A new project draws its blocks from a set of its own, named like the project (as after a reopen).
    if (state.projects.some(p => p.set === NEW_PROJECT_SET)) {
      state = { ...state, projects: state.projects.map(p => (p.set === NEW_PROJECT_SET ? { ...p, set: p.id } : p)) };
      const add: Record<string, string[]> = {};
      for (const p of state.projects) if (!own(catalog.sets, p.id)) add[p.id] = [];
      catalog = { sets: { ...catalog.sets, ...add } };
    }
    const key = "project" in cmd && "canvas" in cmd ? canvasKey(cmd.project, cmd.canvas) : null;
    return { result: r.result, snapshot: key ? snapshot(state, key) : null };
  };

  // ── importing an agent's material as a block ──
  const importBlock = (raw: unknown): ImportResult => {
    const obj = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const opId = typeof obj.id === "string" ? obj.id : "";
    const refuse = (reason: ImportRefusal, message: string): ImportResult => ({ ok: false, kind: "block.import", id: opId, reason, message });
    const c = checkImport(raw);
    if (!c.ok) return refuse("bad-command", c.message);
    const req = c.req;
    fresh();
    conflict = null;
    if (stale) return refuse("storage", "the projects folder cannot be read again after a failed write; nothing was imported");
    if (!opts.hash) return refuse("storage", "no content hash available for imports");
    const hash = opts.hash;
    const fp = JSON.stringify({ project: req.project, block: req.block ?? null, title: req.title, entry: req.entry,
      files: [...req.files].sort((a, b) => (a.path < b.path ? -1 : 1)).map(f => [f.path, hash(f.bytes)]) });

    // An answered id: the same answer, or id-reused (ids of imports are one space across projects).
    for (const list of imports.values()) {
      const was = list.find(x => x.id === req.id);
      if (was) return was.fp === fp ? was.result : refuse("id-reused", `the id ${req.id} was already used for another import`);
    }
    if (!state.projects.some(p => p.id === req.project)) return refuse("unknown-project", `no project ${req.project}`);

    const dir = projectDir(req.project);
    const blocksDir = `${dir}/blocks`;
    const pjPath = `${dir}/project.json`;
    // Set while a replaced copy waits aside: until project.json names the new one, a failure puts the old one back.
    let aside: { old: string; target: string; undo: string } | null = null;
    let blockId: string | null = null;                         // known once chosen, for the recovery below
    try {
      // A copy this operation already published (a crash came after it): finish from there.
      let id: string | null = null;
      for (const e of fs.list(blocksDir) ?? []) {
        if (!e.dir || e.name.startsWith(".")) continue;
        const mk = decodeMarker(fs.readText(`${blocksDir}/${e.name}/.import.json`));
        if (mk && mk.op === req.id) {
          // The copy of this operation id is there, but of another payload: the same id for different material is
          // refused, and nothing is touched or recorded (the real retry must still be able to finish).
          if (mk.fp !== fp) return refuse("id-reused", `the id ${req.id} was already used for another import (its copy is block ${e.name})`);
          id = e.name;
          break;
        }
      }
      const published = id !== null;
      if (id !== null && req.block !== undefined && id !== req.block) return record(req.project, req.id, fp, refuse("bad-command", `the id ${req.id} imported block ${id}, not ${req.block}`));
      if (id === null) id = req.block ?? freeBlockId([...(own(catalog.sets, req.project) ?? []), ...(fs.list(blocksDir) ?? []).map(e => e.name)]);
      blockId = id;
      const text = fs.readText(pjPath);
      if (text === null) throw new Error(`${pjPath} is missing`);
      if (text !== known.get(pjPath)) { conflict = pjPath; throw new Error("project.json was changed outside the server"); }
      const finalFile = blockFile(id, req.entry);

      if (!published) {
        // 1. The copy, under a temp name: checked in place before anything visible changes.
        const tag = tmpTag();
        const tmpName = `${TMP_PREFIX}${tag}-${id}`;
        const tmp = `${blocksDir}/${tmpName}`;
        fs.mkdir(tmp);
        try {
          for (const f of req.files) {
            const slash = f.path.lastIndexOf("/");
            if (slash > 0) fs.mkdir(`${tmp}/${f.path.slice(0, slash)}`);
            fs.writeBytes(`${tmp}/${f.path}`, f.bytes);
          }
          fs.writeFile(`${tmp}/.import.json`, encodeMarker({ op: req.id, fp, title: req.title, entry: req.entry }));
          fs.syncDir(tmp);
          // 2. The project with this block, checked by the project rules against the temp copy.
          const trial = withImportedBlock(text, id, req.title, `blocks/${tmpName}/${req.entry}`);
          if (!trial.ok) { fs.remove(tmp); return record(req.project, req.id, fp, refuse("not-importable", trial.message)); }
          const trialPath = `${dir}/${TMP_PREFIX}${tag}-project.json`;
          fs.writeFile(trialPath, trial.text);
          const checked = opts.loadProject(trialPath);
          fs.remove(trialPath);
          if (!checked.model) { fs.remove(tmp); return record(req.project, req.id, fp, refuse("invalid", checked.errors.join("; "))); }
          // 3. Swap the copy in: the previous one is set aside first and comes back if a crash interrupts.
          const target = `${blocksDir}/${id}`;
          if ((fs.list(blocksDir) ?? []).some(e => e.name === id)) {
            const old = `${blocksDir}/.old-${id}-${tag}`;
            fs.rename(target, old);
            aside = { old, target, undo: `${blocksDir}/${TMP_PREFIX}undo-${tag}-${id}` };
            fs.rename(tmp, target);
            fs.syncDir(blocksDir);
          } else {
            fs.rename(tmp, target);
            fs.syncDir(blocksDir);
          }
        } catch (e) {
          try { fs.remove(tmp); } catch { /* cleared on the next open */ }
          throw e;
        }
      }

      // 4. The block in project.json (skipped when a retry finds it there already).
      const edit = withImportedBlock(text, id, req.title, finalFile);
      if (!edit.ok) { putBack(aside); return record(req.project, req.id, fp, refuse("not-importable", edit.message)); }
      if (!edit.same) writeAtomic(pjPath, edit.text);
      // project.json names the new copy: the old one can go.
      if (aside) { try { fs.remove(aside.old); } catch { /* removed on the next open */ } }
      // 5. Only now, with the block in the catalog, the answer is recorded. updated: the id was in project.json already.
      return record(req.project, req.id, fp, { ok: true, kind: "block.import", id: req.id, project: req.project, block: id, updated: edit.updated });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      const external = conflict !== null;
      conflict = null;
      // Where did it stop? The commit point is project.json (on disk) naming this operation's copy. Past it the
      // blocks are never touched again: only the answer is missing. Before it the previous copy goes back.
      let committed = false;
      try { committed = recoverImport(blockId, req.id, pjPath, blocksDir, aside); } catch { /* the next open settles it */ }
      stale = true;
      fresh();
      if (committed) {
        return refuse("unrecorded", `the block ${blockId} is in the project, but its answer was not stored (${why}); send the same operation again to record it`);
      }
      if (external) return refuse("conflict", `${why}; it was read again and nothing was imported`);
      return refuse("storage", `not imported: ${why}`);
    }
  };

  const present = (path: string): boolean => {
    const slash = path.lastIndexOf("/");
    return (fs.list(path.slice(0, slash)) ?? []).some(e => e.name === path.slice(slash + 1));
  };

  /**
   * Put a set-aside copy back in place of the new one (the replacement did not reach project.json). Only when the
   * old copy is really there: the new one is never moved away without the old one to take its place.
   */
  const putBack = (a: { old: string; target: string; undo: string } | null): void => {
    if (!a || !present(a.old)) return;
    if (present(a.target)) fs.rename(a.target, a.undo);
    fs.rename(a.old, a.target);
    fs.remove(a.undo);
  };

  /**
   * After a failed import: has project.json on disk taken this operation's copy (the commit point)? If so, keep the
   * new copy and drop the old one; if not, put the old one back. The same rule as settleBlocks on open.
   */
  const recoverImport = (id: string | null, op: string, pjPath: string, blocksDir: string, a: { old: string; target: string; undo: string } | null): boolean => {
    if (id === null) { putBack(a); return false; }
    const marker = decodeMarker(fs.readText(`${blocksDir}/${id}/.import.json`));
    const committed = marker !== null && marker.op === op && replacementInEffect(fs.readText(pjPath) ?? "", id, marker);
    if (committed) { if (a && present(a.old)) fs.remove(a.old); }
    else putBack(a);
    return committed;
  };

  /** Write the answer of an import into the project's record, then read the folder again (the catalog changed). */
  const record = (project: string, id: string, fp: string, result: ImportResult): ImportResult => {
    const list = [...(imports.get(project) ?? []), { id, seq: nextSeq, fp, result }].slice(-DONE_LIMIT);
    const h: Home = { kind: "project", project };
    writeAtomic(projectStore(project), encodeStoreFile(projectOrder.get(project) ?? null, doneFor(h, state, metas), list));
    reload();
    return result;
  };

  return {
    root,
    get problems() { fresh(); return problems; },
    getState: () => { fresh(); return state; },
    getCatalog: () => { fresh(); return catalog; },
    getSnapshot: (p, c) => { fresh(); return snapshot(state, canvasKey(p, c)); },
    commit,
    importBlock,
  };
}
