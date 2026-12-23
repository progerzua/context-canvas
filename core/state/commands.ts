// The state of projects and their canvases, and the commands that change it. One owner: the store applies
// commands through the pure function applyCommand; pages only propose them. In 1.4 the server runs the same
// function in its queue. No DOM and no storage here: persistence is the caller's adapter (commit).
//
// Compiled with `tsc --strict` (core/state/tsconfig.json) to core/state/dist/commands.js; the Node tests import
// it and the build embeds it in the pages. The contract is described in docs/FORMAT.md ("Project state").

// ---------- data ----------

export interface Pos { x: number; y: number }

/** A block on a canvas. manual: the reader's position; null = no manual position, the page places it. */
export interface Placement { manual: Pos | null }

/** A pin: a point on a canvas in world coordinates, numbered for the reader ("P3"). */
export interface Pin { id: string; n: number; x: number; y: number; note: string }

/** One step of a Collection's tour: one target (a block of the canvas), with its own comment. occurrence is the
 *  step's stable id in its tour: the same block twice is two occurrences. range: lines the block shows. */
export interface TourStep { occurrence: string; block: string; range?: [number, number]; caption: string; title?: string }
/** A tour of a Collection (a canvas): its own route through its blocks. Never empty. */
export interface Tour { id: string; title: string; steps: TourStep[] }

/** One canvas. rev grows by one on every applied change of this canvas (placements, pins and tours together). */
export interface CanvasState {
  rev: number;
  title: string;
  placements: Record<string, Placement>;
  pins: Pin[];
  /** The last manual position of blocks taken off this canvas, used when they come back (place without "to"). */
  remembered: Record<string, Pos>;
  /** Positions and pins of an earlier version were imported (once). */
  imported: boolean;
  /** The Collection's own tours. State written before tours existed may lack it: read it through toursOf. */
  tours: Tour[];
}

export interface ProjectInfo { id: string; title: string; set: string; canvases: string[] }

/** What a command id was used for, and its answer: a retry gets the same answer, another use of the id is refused. */
export interface DoneEntry { fp: string; result: Result }

export interface StoreState {
  projects: ProjectInfo[];
  /** By key "project~canvas". */
  canvases: Record<string, CanvasState>;
  done: Record<string, DoneEntry>;
  doneOrder: string[];
}

/** What the store knows from the build: the block sets (a project draws its blocks from one). */
export interface Catalog {
  sets: Record<string, string[]>;
  /** The lines each block shows, by block set and then block id ("C1" of two sets may show different lines). A block
   *  absent here has no known lines (none to show, or the code could not be read): a tour step cannot name its lines. */
  lines?: Record<string, Record<string, number[]>>;
}

/** What a canvas page sees: the confirmed state of one canvas. imported: the one-time import of an earlier
 *  version's positions and pins was done, so the page does not offer it again. */
export interface CanvasSnapshot { rev: number; placements: Record<string, Placement>; pins: Pin[]; imported: boolean; tours: Tour[] }

// ---------- commands ----------

interface Base { id: string }
interface OnCanvas extends Base { project: string; canvas: string }
export interface MoveCmd extends OnCanvas { kind: "move"; block: string; expect: Pos | null; to: Pos | null }
/** to: a position the page chose; null: automatic; absent: the remembered position if any, else automatic. */
export interface PlaceCmd extends OnCanvas { kind: "place"; block: string; to?: Pos | null }
export interface UnplaceCmd extends OnCanvas { kind: "unplace"; block: string }
export interface ResetCmd extends OnCanvas { kind: "reset"; expectRev: number }
export interface PinAddCmd extends OnCanvas { kind: "pin.add"; pin: { id: string; x: number; y: number; note: string } }
export interface PinNoteCmd extends OnCanvas { kind: "pin.note"; pin: string; note: string; expect: string }
export interface PinRemoveCmd extends OnCanvas { kind: "pin.remove"; pin: string }
export interface PinsClearCmd extends OnCanvas { kind: "pins.clear"; expectRev: number }
export interface ImportLegacyCmd extends OnCanvas { kind: "import.legacy"; positions: Record<string, Pos>; pins: { x: number; y: number; note: string }[] }
export interface ProjectCreateCmd extends Base { kind: "project.create"; title: string; set: string }
export interface CanvasCreateCmd extends Base { kind: "canvas.create"; project: string; title: string }

/** A new tour of the canvas: every target placed on it, every range fully shown by its block. */
export interface TourCreateCmd extends OnCanvas { kind: "tour.create"; tour: Tour }
/** A step into a tour, before the step "before" (null: at the end). */
export interface TourStepAddCmd extends OnCanvas { kind: "tour.step.add"; tour: string; step: TourStep; before: string | null }
/** New text or range of a step, if the step is still exactly "expect". The target never changes (that is a new occurrence).
 *  title "" removes the title; range null removes the range. A step whose block is off the canvas keeps its range. */
export interface TourStepEditCmd extends OnCanvas { kind: "tour.step.edit"; tour: string; occurrence: string; set: { caption?: string; title?: string; range?: [number, number] | null }; expect: TourStep }
/** Remove a step that is still exactly "expect". The last step is never removed alone: a tour has steps. */
export interface TourStepRemoveCmd extends OnCanvas { kind: "tour.step.remove"; tour: string; occurrence: string; expect: TourStep }
/** Remove a tour that is still exactly "expect" (all of it: title, steps in order, each step's fields). */
export interface TourRemoveCmd extends OnCanvas { kind: "tour.remove"; tour: string; expect: Tour }

export type Command = MoveCmd | PlaceCmd | UnplaceCmd | ResetCmd | PinAddCmd | PinNoteCmd | PinRemoveCmd | PinsClearCmd
  | ImportLegacyCmd | ProjectCreateCmd | CanvasCreateCmd
  | TourCreateCmd | TourStepAddCmd | TourStepEditCmd | TourStepRemoveCmd | TourRemoveCmd;
export type Kind = Command["kind"];

// ---------- results, typed by kind ----------

export type Reason = "stale" | "unknown-project" | "unknown-canvas" | "unknown-block" | "not-placed" | "already-placed"
  | "unknown-pin" | "duplicate-pin" | "already-imported" | "id-reused" | "bad-command" | "storage"
  | "unknown-tour" | "duplicate-tour" | "unknown-step" | "duplicate-step" | "last-step" | "bad-lines";

interface CanvasDone { id: string; canvas: string; rev: number }
export type Done =
  | ({ ok: true; kind: "move" | "place" } & CanvasDone & { block: string; placement: Placement })
  | ({ ok: true; kind: "unplace" } & CanvasDone & { block: string })
  | ({ ok: true; kind: "reset" | "pins.clear" } & CanvasDone)
  | ({ ok: true; kind: "pin.add" | "pin.note" } & CanvasDone & { pin: Pin })
  | ({ ok: true; kind: "pin.remove" } & CanvasDone & { pin: string })
  | ({ ok: true; kind: "import.legacy" } & CanvasDone & { positions: number; pins: number })
  | { ok: true; kind: "project.create"; id: string; project: string }
  | { ok: true; kind: "canvas.create"; id: string; project: string; canvas: string }
  | ({ ok: true; kind: "tour.create" | "tour.step.add" | "tour.step.edit" | "tour.step.remove" } & CanvasDone & { tour: Tour })
  | ({ ok: true; kind: "tour.remove" } & CanvasDone & { tour: string });
export interface Refusal { ok: false; kind: Kind | "unknown"; id: string; reason: Reason; message: string; canvas?: string; rev?: number; current?: unknown }
export type Result = Done | Refusal;

export const DONE_LIMIT = 500;
export const canvasKey = (project: string, canvas: string): string => `${project}~${canvas}`;

// ---------- small helpers ----------

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isPos = (v: unknown): v is Pos => isObj(v) && Object.keys(v).length === 2 && Number.isFinite(v.x) && Number.isFinite(v.y);
const isWholePos = (v: unknown): v is Pos => isPos(v) && Number.isInteger(v.x) && Number.isInteger(v.y);
const samePos = (a: Pos | null, b: Pos | null): boolean => (a === null || b === null ? a === b : a.x === b.x && a.y === b.y);
const ID_RE = /^[\w.:~-]{1,120}$/;
// Ids that name members of every JS object are never accepted, so a lookup can never hit the prototype.
const RESERVED = new Set(["__proto__", "constructor", "prototype", "hasOwnProperty", "toString", "valueOf"]);
const KEY_RE = /^[a-z][a-z0-9_-]{0,63}$/;                       // project and canvas ids, as in the descriptions
const BLOCK_RE = /^(?:[a-z][a-z0-9_-]{0,63}\/)?[A-Z]\d{1,6}$/;  // "C1" or "ns/C1"
const PIN_RE = /^[\w.:-]{1,60}$/;

/** A record's own value for a key, never one inherited from Object.prototype. */
export function own<T>(o: Record<string, T>, k: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined;
}

/** A stable fingerprint of a command (keys sorted), to tell a retry from another use of the same id. */
export function fingerprint(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(fingerprint).join(",")}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${fingerprint(v[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

/** A short id from a title: Ukrainian and Russian letters transliterated, at most 40 characters, unique in `taken`. */
export function slug(title: string, taken: Set<string>): string {
  const T: Record<string, string> = { а: "a", б: "b", в: "v", г: "h", ґ: "g", д: "d", е: "e", є: "ie", ж: "zh", з: "z", и: "y", і: "i", ї: "i", й: "i", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ь: "", ю: "iu", я: "ia", ы: "y", э: "e", ё: "io", ъ: "" };
  let base = [...title.toLowerCase()].map(ch => own(T, ch) ?? ch).join("").normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "p";
  if (!/^[a-z]/.test(base)) base = "p-" + base;
  base = base.slice(0, 40).replace(/-+$/, "");
  if (RESERVED.has(base)) base = "p-" + base;
  let id = base, n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
}

// ---------- validation (the boundary: postMessage, JSON) ----------

// The shape of a tour and of a step, checked the same way for a command, a canvas file and the read model
// (core/state/collection.ts). Membership, block existence and lines need the state and are checked by the caller.
export const TOUR_LIMITS = { steps: 500, caption: 2000, title: 200 } as const;
const OCC_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Problems of one step's shape; `where` names the step in each message. */
export function checkTourStep(v: unknown, where: string): string[] {
  if (!isObj(v)) return [`${where}: must be an object`];
  const out: string[] = [];
  for (const f of Object.keys(v)) if (!["occurrence", "block", "range", "caption", "title"].includes(f)) out.push(`${where}: unknown field "${f}"`);
  if (typeof v.occurrence !== "string" || !OCC_RE.test(v.occurrence) || RESERVED.has(v.occurrence)) out.push(`${where}.occurrence must match ${OCC_RE}`);
  if (typeof v.block !== "string" || !BLOCK_RE.test(v.block)) out.push(`${where}.block is not a block id ("C1" or "ns/C1")`);
  if (typeof v.caption !== "string" || !v.caption.trim() || v.caption.length > TOUR_LIMITS.caption) out.push(`${where}.caption is required (at most ${TOUR_LIMITS.caption} characters)`);
  if (v.title !== undefined && (typeof v.title !== "string" || v.title.length > TOUR_LIMITS.title)) out.push(`${where}.title must be a string of at most ${TOUR_LIMITS.title} characters`);
  if (v.range !== undefined) out.push(...checkRange(v.range, `${where}.range`));
  return out;
}

function checkRange(r: unknown, where: string): string[] {
  if (!Array.isArray(r) || r.length !== 2 || !Number.isInteger(r[0]) || !Number.isInteger(r[1]) || (r[0] as number) < 1) return [`${where} must be [from, to], whole line numbers from 1`];
  if ((r[1] as number) < (r[0] as number)) return [`${where} ends before it starts`];
  return [];
}

/** Problems of a tour's shape: id, title, non-empty steps with distinct occurrences. */
export function checkTour(v: unknown, where: string): string[] {
  if (!isObj(v)) return [`${where}: must be an object`];
  const out: string[] = [];
  for (const f of Object.keys(v)) if (!["id", "title", "steps"].includes(f)) out.push(`${where}: unknown field "${f}"`);
  if (typeof v.id !== "string" || !KEY_RE.test(v.id) || RESERVED.has(v.id)) out.push(`${where}.id must match ${KEY_RE} and not be a reserved name`);
  if (typeof v.title !== "string" || !v.title.trim() || v.title.length > TOUR_LIMITS.title) out.push(`${where}.title: a tour needs a name (at most ${TOUR_LIMITS.title} characters)`);
  if (!Array.isArray(v.steps) || !v.steps.length || v.steps.length > TOUR_LIMITS.steps) { out.push(`${where}.steps must be a non-empty list of at most ${TOUR_LIMITS.steps}`); return out; }
  const seen = new Map<string, number>();
  v.steps.forEach((s: unknown, k: number) => {
    const w = `${where}.steps[${k}]`;
    out.push(...checkTourStep(s, w));
    if (isObj(s) && typeof s.occurrence === "string") {
      if (seen.has(s.occurrence)) out.push(`${w}.occurrence ${s.occurrence} is already used by step ${seen.get(s.occurrence)}`);
      else seen.set(s.occurrence, k);
    }
  });
  return out;
}

/** A step in its canonical shape (fields in one order, no empty optionals): what is stored and compared. */
export function cleanStep(s: TourStep): TourStep {
  return {
    occurrence: s.occurrence, block: s.block, ...(s.range ? { range: [s.range[0], s.range[1]] as [number, number] } : {}),
    caption: s.caption, ...(s.title ? { title: s.title } : {}),
  };
}
export function cleanTour(t: Tour): Tour {
  return { id: t.id, title: t.title, steps: t.steps.map(cleanStep) };
}

type Check = { ok: true; cmd: Command } | { ok: false; message: string };
const FIELDS: Record<Kind, string[]> = {
  "move": ["block", "expect", "to"], "place": ["block", "to"], "unplace": ["block"], "reset": ["expectRev"],
  "pin.add": ["pin"], "pin.note": ["pin", "note", "expect"], "pin.remove": ["pin"], "pins.clear": ["expectRev"],
  "import.legacy": ["positions", "pins"], "project.create": ["title", "set"], "canvas.create": ["project", "title"],
  "tour.create": ["tour"], "tour.step.add": ["tour", "step", "before"], "tour.step.edit": ["tour", "occurrence", "set", "expect"],
  "tour.step.remove": ["tour", "occurrence", "expect"], "tour.remove": ["tour", "expect"],
};
const ON_CANVAS = new Set<Kind>(["move", "place", "unplace", "reset", "pin.add", "pin.note", "pin.remove", "pins.clear", "import.legacy",
  "tour.create", "tour.step.add", "tour.step.edit", "tour.step.remove", "tour.remove"]);

export function validateCommand(v: unknown): Check {
  const bad = (message: string): Check => ({ ok: false, message });
  if (!isObj(v)) return bad("a command must be an object");
  const kind = v.kind;
  if (typeof kind !== "string" || !Object.prototype.hasOwnProperty.call(FIELDS, kind)) return bad(`unknown command kind ${JSON.stringify(kind)}`);
  const k = kind as Kind;
  const allowed = ["kind", "id", ...(ON_CANVAS.has(k) ? ["project", "canvas"] : []), ...(FIELDS[k] ?? [])];
  for (const f of Object.keys(v)) if (!allowed.includes(f)) return bad(`unknown field "${f}"`);
  if (typeof v.id !== "string" || !ID_RE.test(v.id) || RESERVED.has(v.id)) return bad(`"id" must be 1–120 of [A-Za-z0-9_.:~-] and not a reserved name`);
  const key = (f: string) => typeof v[f] === "string" && KEY_RE.test(v[f] as string) && !RESERVED.has(v[f] as string);
  if (ON_CANVAS.has(k) || k === "canvas.create") if (!key("project")) return bad(`"project" is not a project id`);
  if (ON_CANVAS.has(k) && !key("canvas")) return bad(`"canvas" is not a canvas id`);
  const block = () => typeof v.block === "string" && BLOCK_RE.test(v.block);
  const occ = (x: unknown) => typeof x === "string" && OCC_RE.test(x) && !RESERVED.has(x);
  const text = (f: string, max: number) => typeof v[f] === "string" && (v[f] as string).length <= max;
  switch (k) {
    case "move":
      if (!block()) return bad(`"block" is not a block id ("C1" or "ns/C1")`);
      // The expected position is compared with what is stored, which may be fractional (a description may give
      // "x": 1.5); a new position is whole pixels (the page rounds it).
      if (v.expect !== null && !isPos(v.expect)) return bad(`"expect" must be { "x", "y" } or null`);
      if (v.to !== null && !isWholePos(v.to)) return bad(`"to" must be whole pixels { "x", "y" } or null`);
      break;
    case "place":
      if (!block()) return bad(`"block" is not a block id ("C1" or "ns/C1")`);
      if ("to" in v && v.to !== null && !isWholePos(v.to)) return bad(`"to" must be whole pixels { "x", "y" }, null (automatic) or absent (as before)`);
      break;
    case "unplace":
      if (!block()) return bad(`"block" is not a block id ("C1" or "ns/C1")`);
      break;
    case "reset": case "pins.clear":
      if (!Number.isInteger(v.expectRev) || (v.expectRev as number) < 0) return bad(`"expectRev" must be the canvas revision the reader saw`);
      break;
    case "pin.add": {
      const p = v.pin;
      if (!isObj(p) || Object.keys(p).some(f => !["id", "x", "y", "note"].includes(f))) return bad(`"pin" must be { "id", "x", "y", "note" }`);
      if (typeof p.id !== "string" || !PIN_RE.test(p.id) || RESERVED.has(p.id)) return bad(`"pin.id" must be 1–60 of [A-Za-z0-9_.:-]`);
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return bad(`"pin" needs numeric "x" and "y"`);
      if (typeof p.note !== "string" || p.note.length > 2000) return bad(`"pin.note" must be a string`);
      break;
    }
    case "pin.note":
      if (typeof v.pin !== "string" || !PIN_RE.test(v.pin)) return bad(`"pin" must be a pin id`);
      if (!text("note", 2000) || !text("expect", 2000)) return bad(`"note" and "expect" must be strings`);
      break;
    case "pin.remove":
      if (typeof v.pin !== "string" || !PIN_RE.test(v.pin)) return bad(`"pin" must be a pin id`);
      break;
    case "import.legacy": {
      if (!isObj(v.positions)) return bad(`"positions" must be { "C1": { "x", "y" } }`);
      for (const [b, p] of Object.entries(v.positions)) if (!BLOCK_RE.test(b) || !isPos(p)) return bad(`"positions.${b}" must be a block id with { "x", "y" }`);
      if (!Array.isArray(v.pins) || v.pins.some(p => !isObj(p) || !Number.isFinite(p.x) || !Number.isFinite(p.y) || typeof p.note !== "string")) return bad(`"pins" must be [{ "x", "y", "note" }]`);
      break;
    }
    case "project.create":
      if (!text("title", 200) || !(v.title as string).trim()) return bad(`a project needs a name ("title")`);
      if (typeof v.set !== "string" || !v.set) return bad(`"set" must name a block set`);
      break;
    case "tour.create": {
      const e = checkTour(v.tour, "tour");
      if (e.length) return bad(e.join("; "));
      break;
    }
    case "tour.step.add": {
      if (!key("tour")) return bad(`"tour" is not a tour id`);
      const e = checkTourStep(v.step, "step");
      if (e.length) return bad(e.join("; "));
      if (v.before !== null && !occ(v.before)) return bad(`"before" must be an occurrence of the tour or null (at the end)`);
      break;
    }
    case "tour.step.edit": {
      if (!key("tour") || !occ(v.occurrence)) return bad(`"tour" and "occurrence" must name a step`);
      const set = v.set;
      if (!isObj(set) || !Object.keys(set).length || Object.keys(set).some(f => !["caption", "title", "range"].includes(f))) return bad(`"set" must give "caption", "title" and/or "range"`);
      if (set.caption !== undefined && (typeof set.caption !== "string" || !set.caption.trim() || set.caption.length > TOUR_LIMITS.caption)) return bad(`"set.caption" must be a non-empty string of at most ${TOUR_LIMITS.caption} characters`);
      if (set.title !== undefined && (typeof set.title !== "string" || set.title.length > TOUR_LIMITS.title)) return bad(`"set.title" must be a string of at most ${TOUR_LIMITS.title} characters ("" removes it)`);
      if (set.range !== undefined && set.range !== null) { const e = checkRange(set.range, "set.range"); if (e.length) return bad(e.join("; ")); }
      const e = checkTourStep(v.expect, "expect");
      if (e.length) return bad(e.join("; "));
      break;
    }
    case "tour.step.remove": {
      if (!key("tour") || !occ(v.occurrence)) return bad(`"tour" and "occurrence" must name a step`);
      const e = checkTourStep(v.expect, "expect");
      if (e.length) return bad(e.join("; "));
      break;
    }
    case "tour.remove": {
      if (!key("tour")) return bad(`"tour" is not a tour id`);
      const e = checkTour(v.expect, "expect");
      if (e.length) return bad(e.join("; "));
      break;
    }
    case "canvas.create":
      if (!text("title", 200) || !(v.title as string).trim()) return bad(`a canvas needs a name ("title")`);
      break;
  }
  return { ok: true, cmd: v as unknown as Command };
}

// ---------- applying ----------

/** The tours of a canvas; [] for state written before tours existed (a browser's stored state, an old file). */
export function toursOf(c: { tours?: unknown }): Tour[] {
  return Array.isArray(c.tours) ? (c.tours as Tour[]) : [];
}

export function snapshot(state: StoreState, key: string): CanvasSnapshot | null {
  const c = own(state.canvases, key);
  return c ? { rev: c.rev, placements: c.placements, pins: c.pins, imported: c.imported, tours: toursOf(c) } : null;
}

/**
 * Apply one command. Pure: returns the next state (the input is not changed) and the result.
 * - An id already used for the same command returns its stored answer and changes nothing (a retry or a late
 *   duplicate never applies twice and never takes a canvas back to an older revision); used for a different
 *   command, it is refused ("id-reused") and changes nothing.
 * - Refusals are recorded like successes, except "storage" (made by commit when the write failed: nothing was
 *   recorded then, so a retry can succeed).
 */
export function applyCommand(state: StoreState, cmd: Command, catalog: Catalog): { state: StoreState; result: Result } {
  const fp = fingerprint(cmd);
  const prev = own(state.done, cmd.id);
  if (prev) {
    if (prev.fp === fp) return { state, result: prev.result };
    return { state, result: { ok: false, kind: cmd.kind, id: cmd.id, reason: "id-reused", message: `the id ${cmd.id} was already used for another command` } };
  }
  const { state: next, result } = run(state, cmd, catalog);
  return record(next, cmd.id, fp, result);
}

function run(state: StoreState, cmd: Command, catalog: Catalog): { state: StoreState; result: Result } {
  const refuse = (reason: Reason, message: string, extra: Partial<Refusal> = {}) =>
    ({ state, result: { ok: false as const, kind: cmd.kind, id: cmd.id, reason, message, ...extra } });

  if (cmd.kind === "project.create") {
    if (!own(catalog.sets, cmd.set)) return refuse("bad-command", `no block set ${cmd.set}`);
    const id = slug(cmd.title.trim(), new Set(state.projects.map(p => p.id)));
    return { state: { ...state, projects: [...state.projects, { id, title: cmd.title.trim(), set: cmd.set, canvases: [] }] },
      result: { ok: true, kind: "project.create", id: cmd.id, project: id } };
  }
  if (cmd.kind === "canvas.create") {
    const p = state.projects.find(p => p.id === cmd.project);
    if (!p) return refuse("unknown-project", `no project ${cmd.project}`);
    const cid = slug(cmd.title.trim(), new Set(p.canvases));
    const canvas: CanvasState = { rev: 0, title: cmd.title.trim(), placements: {}, pins: [], remembered: {}, imported: false, tours: [] };
    return {
      state: { ...state, projects: state.projects.map(q => (q === p ? { ...q, canvases: [...q.canvases, cid] } : q)), canvases: { ...state.canvases, [canvasKey(p.id, cid)]: canvas } },
      result: { ok: true, kind: "canvas.create", id: cmd.id, project: p.id, canvas: cid },
    };
  }

  // Canvas-level commands.
  const key = canvasKey(cmd.project, cmd.canvas);
  const c = own(state.canvases, key);
  if (!c) return refuse("unknown-canvas", `no canvas ${key}`, { canvas: key });
  const at = { canvas: key, rev: c.rev };
  const put = (next: CanvasState) => ({ ...state, canvases: { ...state.canvases, [key]: { ...next, rev: c.rev + 1 } } });
  const base = { id: cmd.id, canvas: key, rev: c.rev + 1 };
  const project = state.projects.find(p => p.id === cmd.project);
  const inSet = (b: string) => !!project && (own(catalog.sets, project.set) ?? []).includes(b);
  const tours = toursOf(c);
  const putTours = (next: Tour[]) => put({ ...c, tours: next });
  const findTour = (id: string) => tours.find(t => t.id === id);
  /** Why a target cannot be (re)aimed at: not a block of the project, not on this canvas, lines not fully shown. */
  const targetRefusal = (where: string, block: string, range: [number, number] | undefined) => {
    if (!inSet(block)) return refuse("unknown-block", `${where}: ${block} is not a block of project ${cmd.project}`, at);
    if (!own(c.placements, block)) return refuse("not-placed", `${where}: ${block} is not on canvas ${key}; a tour names only blocks of its own canvas`, at);
    if (range) {
      const shown = project ? own(own(catalog.lines ?? {}, project.set) ?? {}, block) : undefined;
      if (!shown) return refuse("bad-lines", `${where}: the lines of ${block} are not available, so a step cannot name lines ${range[0]}-${range[1]}`, at);
      const has = new Set(shown), miss: number[] = [];
      for (let n = range[0]; n <= range[1]; n++) if (!has.has(n)) miss.push(n);
      if (miss.length) return refuse("bad-lines", `${where}: ${block}:${range[0]}-${range[1]} — line${miss.length > 1 ? "s" : ""} ${miss.join(", ")} not shown in ${block}`, at);
    }
    return null;
  };
  const same = (a: unknown, b: unknown) => fingerprint(a) === fingerprint(b);

  switch (cmd.kind) {
    case "move": {
      const now = own(c.placements, cmd.block);
      if (!now) return refuse("not-placed", `${cmd.block} is not on canvas ${key}`, at);
      if (!samePos(now.manual, cmd.expect)) return refuse("stale", `${cmd.block} was moved meanwhile`, { ...at, current: { manual: now.manual } });
      const placement: Placement = { manual: cmd.to === null ? null : { x: cmd.to.x, y: cmd.to.y } };
      return { state: put({ ...c, placements: { ...c.placements, [cmd.block]: placement } }), result: { ok: true, kind: "move", ...base, block: cmd.block, placement } };
    }
    case "place": {
      if (!inSet(cmd.block)) return refuse("unknown-block", `${cmd.block} is not a block of project ${cmd.project}`, at);
      if (own(c.placements, cmd.block)) return refuse("already-placed", `${cmd.block} is already on canvas ${key}`, at);
      // to: given → there; null → automatic; absent → where it stood before it was taken off, else automatic.
      const manual = cmd.to === undefined ? (own(c.remembered, cmd.block) ?? null) : cmd.to === null ? null : { x: cmd.to.x, y: cmd.to.y };
      const placement: Placement = { manual: manual ? { x: manual.x, y: manual.y } : null };
      return { state: put({ ...c, placements: { ...c.placements, [cmd.block]: placement } }), result: { ok: true, kind: "place", ...base, block: cmd.block, placement } };
    }
    case "unplace": {
      const now = own(c.placements, cmd.block);
      if (!now) return refuse("not-placed", `${cmd.block} is not on canvas ${key}`, at);
      // Only the placement goes: the block and its links stay in the project, and its position is remembered.
      const placements = { ...c.placements }; delete placements[cmd.block];
      const remembered = now.manual ? { ...c.remembered, [cmd.block]: now.manual } : c.remembered;
      return { state: put({ ...c, placements, remembered }), result: { ok: true, kind: "unplace", ...base, block: cmd.block } };
    }
    case "reset": {
      if (cmd.expectRev !== c.rev) return refuse("stale", `canvas ${key} changed since revision ${cmd.expectRev}`, at);
      // Every block back to automatic placement; pins stay. No history until Undo.
      const placements = Object.fromEntries(Object.keys(c.placements).map(b => [b, { manual: null }]));
      return { state: put({ ...c, placements }), result: { ok: true, kind: "reset", ...base } };
    }
    case "pin.add": {
      if (c.pins.some(p => p.id === cmd.pin.id)) return refuse("duplicate-pin", `pin ${cmd.pin.id} already exists`, at);
      const pin: Pin = { id: cmd.pin.id, n: c.pins.reduce((m, p) => Math.max(m, p.n), 0) + 1, x: cmd.pin.x, y: cmd.pin.y, note: cmd.pin.note };
      return { state: put({ ...c, pins: [...c.pins, pin] }), result: { ok: true, kind: "pin.add", ...base, pin } };
    }
    case "pin.note": {
      const p = c.pins.find(p => p.id === cmd.pin);
      if (!p) return refuse("unknown-pin", `no pin ${cmd.pin}`, at);
      if (p.note !== cmd.expect) return refuse("stale", `the note of pin ${cmd.pin} changed meanwhile`, { ...at, current: p.note });
      const pin = { ...p, note: cmd.note };
      return { state: put({ ...c, pins: c.pins.map(q => (q === p ? pin : q)) }), result: { ok: true, kind: "pin.note", ...base, pin } };
    }
    case "pin.remove": {
      if (!c.pins.some(p => p.id === cmd.pin)) return refuse("unknown-pin", `no pin ${cmd.pin}`, at);
      return { state: put({ ...c, pins: c.pins.filter(p => p.id !== cmd.pin) }), result: { ok: true, kind: "pin.remove", ...base, pin: cmd.pin } };
    }
    case "pins.clear": {
      if (cmd.expectRev !== c.rev) return refuse("stale", `canvas ${key} changed since revision ${cmd.expectRev}`, at);
      return { state: put({ ...c, pins: [] }), result: { ok: true, kind: "pins.clear", ...base } };
    }
    case "import.legacy": {
      if (c.imported) return refuse("already-imported", `canvas ${key} has already imported its old positions and pins`, at);
      // Only placed blocks without a manual position take an old one; old pins follow the existing ones.
      const placements = { ...c.placements };
      let positions = 0;
      for (const [b, p] of Object.entries(cmd.positions)) {
        const now = own(placements, b);
        if (now && !now.manual) { placements[b] = { manual: { x: p.x, y: p.y } }; positions++; }
      }
      // Imported pins get ids no pin on this canvas has yet: a pin the reader already called "legacy-1" keeps its
      // identity, and editing or removing one pin never touches another.
      let n = c.pins.reduce((m, p) => Math.max(m, p.n), 0);
      const taken = new Set(c.pins.map(p => p.id));
      let k = 0;
      const freeId = () => { let id; do id = `legacy-${++k}`; while (taken.has(id)); taken.add(id); return id; };
      const pins = [...c.pins, ...cmd.pins.map(p => ({ id: freeId(), n: ++n, x: p.x, y: p.y, note: p.note }))];
      return { state: put({ ...c, placements, pins, imported: true }), result: { ok: true, kind: "import.legacy", ...base, positions, pins: cmd.pins.length } };
    }
    case "tour.create": {
      if (findTour(cmd.tour.id)) return refuse("duplicate-tour", `canvas ${key} already has a tour ${cmd.tour.id}`, at);
      for (const [k, s] of cmd.tour.steps.entries()) { const r = targetRefusal(`step ${k} (${s.occurrence})`, s.block, s.range); if (r) return r; }
      const tour = cleanTour(cmd.tour);
      return { state: putTours([...tours, tour]), result: { ok: true, kind: "tour.create", ...base, tour } };
    }
    case "tour.step.add": {
      const t = findTour(cmd.tour);
      if (!t) return refuse("unknown-tour", `no tour ${cmd.tour} on canvas ${key}`, at);
      if (t.steps.some(s => s.occurrence === cmd.step.occurrence)) return refuse("duplicate-step", `tour ${cmd.tour} already has a step ${cmd.step.occurrence}`, at);
      if (t.steps.length >= TOUR_LIMITS.steps) return refuse("bad-command", `a tour has at most ${TOUR_LIMITS.steps} steps`, at);
      const at2 = cmd.before === null ? t.steps.length : t.steps.findIndex(s => s.occurrence === cmd.before);
      if (at2 < 0) return refuse("unknown-step", `no step ${cmd.before} in tour ${cmd.tour}`, at);
      const r = targetRefusal(`step ${cmd.step.occurrence}`, cmd.step.block, cmd.step.range);
      if (r) return r;
      const tour = { ...t, steps: [...t.steps.slice(0, at2), cleanStep(cmd.step), ...t.steps.slice(at2)] };
      return { state: putTours(tours.map(x => (x === t ? tour : x))), result: { ok: true, kind: "tour.step.add", ...base, tour } };
    }
    case "tour.step.edit": {
      const t = findTour(cmd.tour);
      if (!t) return refuse("unknown-tour", `no tour ${cmd.tour} on canvas ${key}`, at);
      const s = t.steps.find(x => x.occurrence === cmd.occurrence);
      if (!s) return refuse("unknown-step", `no step ${cmd.occurrence} in tour ${cmd.tour}`, at);
      if (!same(s, cleanStep(cmd.expect))) return refuse("stale", `step ${cmd.occurrence} of tour ${cmd.tour} changed meanwhile`, { ...at, current: s });
      let range = s.range;
      if (cmd.set.range !== undefined && !same(cmd.set.range ?? null, s.range ?? null)) {
        // The range of a step whose block was taken off the canvas is kept as it is until the block comes back.
        if (!own(c.placements, s.block)) return refuse("not-placed", `${s.block} is not on canvas ${key}: the range of step ${s.occurrence} is kept until it comes back`, at);
        if (cmd.set.range) { const r = targetRefusal(`step ${s.occurrence}`, s.block, cmd.set.range); if (r) return r; }
        range = cmd.set.range ?? undefined;
      }
      const title = cmd.set.title !== undefined ? cmd.set.title : s.title;
      const step = cleanStep({ occurrence: s.occurrence, block: s.block, ...(range ? { range } : {}), caption: cmd.set.caption ?? s.caption, ...(title ? { title } : {}) });
      const tour = { ...t, steps: t.steps.map(x => (x === s ? step : x)) };
      return { state: putTours(tours.map(x => (x === t ? tour : x))), result: { ok: true, kind: "tour.step.edit", ...base, tour } };
    }
    case "tour.step.remove": {
      const t = findTour(cmd.tour);
      if (!t) return refuse("unknown-tour", `no tour ${cmd.tour} on canvas ${key}`, at);
      const s = t.steps.find(x => x.occurrence === cmd.occurrence);
      if (!s) return refuse("unknown-step", `no step ${cmd.occurrence} in tour ${cmd.tour}`, at);
      if (!same(s, cleanStep(cmd.expect))) return refuse("stale", `step ${cmd.occurrence} of tour ${cmd.tour} changed meanwhile`, { ...at, current: s });
      if (t.steps.length === 1) return refuse("last-step", `${cmd.occurrence} is the last step of tour ${cmd.tour}; remove the tour with tour.remove`, at);
      const tour = { ...t, steps: t.steps.filter(x => x !== s) };
      return { state: putTours(tours.map(x => (x === t ? tour : x))), result: { ok: true, kind: "tour.step.remove", ...base, tour } };
    }
    case "tour.remove": {
      const t = findTour(cmd.tour);
      if (!t) return refuse("unknown-tour", `no tour ${cmd.tour} on canvas ${key}`, at);
      if (!same(t, cleanTour(cmd.expect))) return refuse("stale", `tour ${cmd.tour} changed meanwhile`, { ...at, current: t });
      return { state: putTours(tours.filter(x => x !== t)), result: { ok: true, kind: "tour.remove", ...base, tour: t.id } };
    }
  }
  const never: never = cmd;
  return never;
}

function record(state: StoreState, id: string, fp: string, result: Result): { state: StoreState; result: Result } {
  const doneOrder = [...state.doneOrder, id];
  const done = { ...state.done, [id]: { fp, result } };
  while (doneOrder.length > DONE_LIMIT) delete done[doneOrder.shift() as string];
  return { state: { ...state, done, doneOrder }, result };
}

/**
 * Apply and persist together: the state and the result of the id in one write. If the write fails, the previous
 * state is kept, nothing is recorded, and the answer is a visible "storage" refusal (a retry can then succeed).
 */
export function commit(state: StoreState, cmd: Command, catalog: Catalog, persist: (s: StoreState) => void): { state: StoreState; result: Result } {
  const r = applyCommand(state, cmd, catalog);
  if (r.state === state) return r;                       // a repeated or reused id: nothing new to write
  try { persist(r.state); }
  catch (e) {
    const key = "project" in cmd && "canvas" in cmd ? canvasKey(cmd.project, cmd.canvas) : undefined;
    const c = key ? own(state.canvases, key) : undefined;
    return { state, result: { ok: false, kind: cmd.kind, id: cmd.id, reason: "storage", message: `not saved: ${e instanceof Error ? e.message : String(e)}`, ...(key ? { canvas: key } : {}), ...(c ? { rev: c.rev } : {}) } };
  }
  return r;
}

/** The page side: may a snapshot replace the confirmed one? Only if it is not older. */
export function newer(local: { rev: number } | null, incoming: { rev: number }): boolean {
  return !local || incoming.rev >= local.rev;
}

/** An empty store, or one seeded from the build's projects (placements from the descriptions). */
export function seed(projects: { id: string; title: string; set: string; canvases: { id: string; title: string; placements: { block: string; x?: number; y?: number }[] }[] }[]): StoreState {
  const state: StoreState = { projects: [], canvases: {}, done: {}, doneOrder: [] };
  for (const p of projects) {
    state.projects.push({ id: p.id, title: p.title, set: p.set, canvases: p.canvases.map(c => c.id) });
    for (const c of p.canvases) state.canvases[canvasKey(p.id, c.id)] = {
      rev: 0, title: c.title, pins: [], remembered: {}, imported: false, tours: [],
      placements: Object.fromEntries(c.placements.map(x => [x.block, { manual: x.x !== undefined && x.y !== undefined ? { x: x.x, y: x.y } : null }])),
    };
  }
  return state;
}
