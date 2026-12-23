// The read model of a Collection: which blocks it holds, in what reading order, where they stand, and the routes
// through them (the Collection's own tours and the compatible routes of imported reviews). Pure and read-only:
// it changes nothing, and the state changes only through the commands of commands.ts.
//
// Step 1: a Collection IS a canvas of a project (collection id = canvas id, the same "project~canvas" key the
// state port uses). Membership and manual positions come from the canvas placements (a store snapshot, or the
// project's description when no state is given). The reading order is the order the placements were declared in:
// a move changes only the position, never the order; a block taken off and placed back comes last.
//
// Origin and presentation stay apart: a block keeps where its code came from (namespace, source, shown lines);
// a Collection and a tour only point at a block id and, for a step, at lines the block already shows.

import { checkTour } from "./commands.js";
import type { Placement, Pos, Tour } from "./commands.js";

// ---------- input ----------

/** What the read model needs to know about a project's blocks, canvases and imported reviews. */
export interface ProjectInput {
  id: string;
  blocks: BlockInput[];
  canvases: CanvasInput[];
  /** The tours of the imported reviews, as written there (local block ids). */
  imported: ImportedTourInput[];
}
export interface BlockInput {
  /** Global id: "C1" for the project's own, "ns/C1" for an imported review's. */
  gid: string;
  /** "" for the project's own blocks. */
  ns: string;
  kind: string;
  /** Line numbers the block shows; null when the block has no lines (an explanation, a comment). */
  lines: number[] | null;
}
export interface CanvasInput { id: string; title: string; placements: { block: string; x?: number; y?: number }[] }
export interface ImportedTourInput {
  ns: string;
  id: string;
  title: string;
  steps: { title: string; caption: string; note?: string; focus: { block: string; a?: number; b?: number }[] }[];
}

/** The live state of one canvas, when a store has it (the snapshot's placements, in their order). */
export interface CanvasStateInput { placements: Record<string, Placement> }

/** A tour of a Collection as its author gives it (and as the canvas stores it): one target per step. */
export type TourInput = Tour;

// ---------- output ----------

export interface CollectionRef { project: string; collection: string }

/** One block of a Collection: its place in the reading order (0-based) and its manual position (null: automatic). */
export interface Member { block: string; index: number; manual: Pos | null }

/** on: the target is in the Collection; off-collection: it was taken off (the step keeps its text and range). */
export type TargetStatus = "on" | "off-collection";

export interface Target { block: string; range: { a: number; b: number } | null; status: TargetStatus }

/** The address of a step: stable across reads, independent of the step's number. */
export interface StepAddress extends CollectionRef { tour: string; occurrence: string }

export interface OwnStep { kind: "single"; n: number; address: StepAddress; title: string; caption: string; target: Target }
export interface OwnTour { kind: "collection"; id: string; title: string; steps: OwnStep[] }

/** A step of an old tour: several targets explained together. Never split, never duplicated. */
export interface GroupStep { kind: "group"; n: number; address: StepAddress; title: string; caption: string; note: string | null; targets: Target[] }
/** An imported review's tour, readable on a Collection that holds at least one block of its namespace. */
export interface ImportedRoute { kind: "imported"; id: string; ns: string; title: string; steps: GroupStep[] }

export interface Collection extends CollectionRef { title: string; members: Member[]; tours: OwnTour[]; routes: ImportedRoute[] }

export type Result<T> = { ok: true; value: T } | { ok: false; errors: string[] };

// ---------- helpers ----------

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

function blockIndex(p: ProjectInput): Map<string, BlockInput> {
  return new Map(p.blocks.map(b => [b.gid, b]));
}

/** The members of a canvas, in declaration order: from the live state when given, else from the description. */
function membersOf(canvas: CanvasInput, state: CanvasStateInput | null): Member[] {
  if (state) {
    return Object.keys(state.placements).map((block, index) => {
      const m = (state.placements[block] as Placement).manual;
      return { block, index, manual: m ? { x: m.x, y: m.y } : null };
    });
  }
  return canvas.placements.map((p, index) => ({
    block: p.block, index, manual: p.x !== undefined && p.y !== undefined ? { x: p.x, y: p.y } : null,
  }));
}

/** Why a block id does not name a block of the project, with a hint when a namespace has it. */
function unknownBlock(p: ProjectInput, idx: Map<string, BlockInput>, block: string): string {
  const near = block.includes("/") ? [] : [...new Set(p.blocks.map(b => b.ns).filter(ns => ns && idx.has(`${ns}/${block}`)))].map(ns => `${ns}/${block}`);
  return `${JSON.stringify(block)} is not a block of project ${p.id}${near.length ? ` (did you mean ${near.join(" or ")}?)` : ""}`;
}

/** Null when every line of a..b is shown by the block, else why not. */
function linesError(b: BlockInput, a: number, z: number): string | null {
  if (!b.lines) return `${b.gid} shows no lines, so a step cannot name lines ${a}-${z} of it`;
  const shown = new Set(b.lines), miss: number[] = [];
  for (let n = a; n <= z; n++) if (!shown.has(n)) miss.push(n);
  return miss.length ? `${b.gid}:${a}-${z} — line${miss.length > 1 ? "s" : ""} ${miss.join(", ")} not shown in ${b.gid}` : null;
}

// ---------- tours of a Collection ----------

/**
 * Check a tour of a Collection as its author gives it (the boundary: JSON from a file, the CLI or the server).
 * Every target must be a member of this Collection now; the lines of a range must be shown by the block.
 */
export function validateTour(p: ProjectInput, collection: string, state: CanvasStateInput | null, raw: unknown): Result<TourInput> {
  const canvas = p.canvases.find(c => c.id === collection);
  if (!canvas) return { ok: false, errors: [`no collection ${collection} in project ${p.id}`] };
  // The shape: the same check as a command and a canvas file (core/state/commands.ts).
  const shape = checkTour(raw, "tour");
  if (shape.length) return { ok: false, errors: shape };
  const tour = raw as Tour;
  const errors: string[] = [];
  const idx = blockIndex(p);
  const members = new Set(membersOf(canvas, state).map(m => m.block));
  tour.steps.forEach((s, k) => {
    const w = `tour.steps[${k}]`;
    const b = idx.get(s.block);
    if (!b) return void errors.push(`${w}.block: ${unknownBlock(p, idx, s.block)}`);
    if (!members.has(s.block)) errors.push(`${w}.block: ${s.block} is not in collection ${collection}; a tour names only blocks of its own collection`);
    if (s.range) { const e = linesError(b, s.range[0], s.range[1]); if (e) errors.push(`${w}.range: ${e}`); }
  });
  return errors.length ? { ok: false, errors } : { ok: true, value: tour };
}

// ---------- reading ----------

/**
 * The read model of one Collection. tours: the Collection's own tours (already validated when they were made);
 * a target taken off the Collection since then reads as off-collection and comes back "on" when it is placed again.
 * A target that is no longer a block of the project at all is an error: the read never guesses.
 */
export function readCollection(p: ProjectInput, collection: string, state: CanvasStateInput | null, tours: readonly TourInput[] = []): Result<Collection> {
  const canvas = p.canvases.find(c => c.id === collection);
  if (!canvas) return { ok: false, errors: [`no collection ${collection} in project ${p.id}`] };
  const idx = blockIndex(p);
  const errors: string[] = [];
  const members = membersOf(canvas, state);
  for (const m of members) if (!idx.has(m.block)) errors.push(`collection ${collection}: member ${unknownBlock(p, idx, m.block)}`);
  const on = new Set(members.map(m => m.block));
  const status = (block: string): TargetStatus => (on.has(block) ? "on" : "off-collection");
  const ref: CollectionRef = { project: p.id, collection };

  const own: OwnTour[] = tours.map(t => ({
    kind: "collection", id: t.id, title: t.title,
    steps: t.steps.map((s, k) => {
      if (!idx.has(s.block)) errors.push(`tour ${t.id} step ${s.occurrence}: ${unknownBlock(p, idx, s.block)}`);
      return {
        kind: "single", n: k + 1, address: { ...ref, tour: t.id, occurrence: s.occurrence },
        title: s.title ?? "", caption: s.caption,
        target: { block: s.block, range: s.range ? { a: s.range[0], b: s.range[1] } : null, status: status(s.block) },
      };
    }),
  }));

  // Imported routes: every tour of a namespace that has at least one block in this Collection, ids "ns/tour".
  const nsOn = new Set(members.map(m => idx.get(m.block)?.ns).filter((ns): ns is string => !!ns));
  const routes: ImportedRoute[] = p.imported.filter(t => nsOn.has(t.ns)).map(t => {
    const id = `${t.ns}/${t.id}`;
    return {
      kind: "imported", id, ns: t.ns, title: t.title,
      steps: t.steps.map((s, k) => ({
        kind: "group", n: k + 1, address: { ...ref, tour: id, occurrence: String(k + 1) },
        title: s.title, caption: s.caption, note: s.note ?? null,
        targets: s.focus.map(f => {
          // A review's tour names its own blocks locally ("C1" is that review's C1).
          const block = f.block.includes("/") ? f.block : `${t.ns}/${f.block}`;
          if (!idx.has(block)) errors.push(`route ${id} step ${k + 1}: ${unknownBlock(p, idx, block)}`);
          return { block, range: f.a !== undefined ? { a: f.a, b: f.b ?? f.a } : null, status: status(block) };
        }),
      })),
    };
  });

  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { ...ref, title: canvas.title, members, tours: own, routes } };
}

// ---------- from a loaded project ----------

/**
 * The input of the read model from the model of core/lib/project.mjs loadProject (after resolveProject, so code
 * blocks carry their shown lines). Checked at runtime: the model comes from JavaScript.
 */
export function projectInput(model: unknown): Result<ProjectInput> {
  const bad = (m: string): Result<ProjectInput> => ({ ok: false, errors: [`project model: ${m}`] });
  if (!isObj(model) || !isObj(model.project) || typeof model.project.id !== "string") return bad("expected the model of loadProject");
  if (!Array.isArray(model.blocks) || !Array.isArray(model.canvases) || !isObj(model.namespaces)) return bad("blocks, canvases and namespaces are required");
  const blocks: BlockInput[] = [];
  for (const b of model.blocks as unknown[]) {
    if (!isObj(b) || typeof b.gid !== "string" || typeof b.ns !== "string" || typeof b.kind !== "string" || !isObj(b.block)) return bad("a block without gid, ns, kind or body");
    const segs = b.block.segments;
    const lines = Array.isArray(segs) ? segs.flatMap(s => (isObj(s) && Array.isArray(s.lines) ? s.lines.map(l => (isObj(l) ? l.n : NaN)) : [])).filter(Number.isInteger) as number[] : null;
    blocks.push({ gid: b.gid, ns: b.ns, kind: b.kind, lines });
  }
  const canvases: CanvasInput[] = [];
  for (const c of model.canvases as unknown[]) {
    if (!isObj(c) || typeof c.id !== "string" || typeof c.title !== "string" || !Array.isArray(c.placements)) return bad("a canvas without id, title or placements");
    canvases.push({ id: c.id, title: c.title, placements: (c.placements as unknown[]).map(x => {
      const pl = x as { block: string; x?: number; y?: number };
      return { block: pl.block, ...(pl.x !== undefined && pl.y !== undefined ? { x: pl.x, y: pl.y } : {}) };
    }) });
  }
  const imported: ImportedTourInput[] = [];
  for (const [ns, s] of Object.entries(model.namespaces)) {
    if (!isObj(s) || !isObj(s.model) || !Array.isArray(s.model.tours)) return bad(`namespace ${ns} without a review model`);
    for (const t of s.model.tours as unknown[]) {
      if (!isObj(t) || typeof t.id !== "string" || !Array.isArray(t.steps)) return bad(`a tour of ${ns} without id or steps`);
      for (const st of t.steps as unknown[]) {
        if (!isObj(st) || !Array.isArray(st.focus) || st.focus.some(f => !isObj(f) || typeof f.block !== "string")) return bad(`a step of tour ${ns}/${t.id} without its targets`);
      }
      imported.push({
        ns, id: t.id, title: typeof t.title === "string" ? t.title : t.id,
        steps: (t.steps as unknown[]).map(x => {
          const st = x as { title?: string; caption?: string; note?: string; focus: { block: string; a?: number; b?: number }[] };
          return {
            title: st.title ?? "", caption: st.caption ?? "", ...(st.note ? { note: st.note } : {}),
            focus: st.focus.map(f => ({ block: f.block, ...(f.a !== undefined ? { a: f.a, b: f.b ?? f.a } : {}) })),
          };
        }),
      });
    }
  }
  return { ok: true, value: { id: model.project.id, blocks, canvases, imported } };
}
