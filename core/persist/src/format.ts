// The files a Project keeps on disk besides project.json, and their runtime validation (the external boundary).
// Pure: text in, typed values or errors out. No file system here (that is disk.ts behind FsOps).
//
//   <root>/<project>/project.json            canvas-project/1: blocks, sources, imports, links, inline canvases
//   <root>/<project>/canvases/<canvas>.json  canvas-state/1: one canvas, its whole state (overrides an inline canvas);
//                                            canvas-state/2: the same plus "tours", written only while it has tours
//   <root>/<project>/.store.json             canvas-store/1: creation order and the answers of project-level ids
//   <root>/.store.json                       canvas-store/1: answers of ids that belong to no existing project
import { checkTour, cleanTour, toursOf } from "../../state/dist/commands.js";
import type { CanvasState, Pin, Placement, Pos, Result, Tour } from "../../state/dist/commands.js";

export const CANVAS_FILE_FORMAT = "canvas-state/1";
/** A canvas with tours of its own. A canvas without tours is written as canvas-state/1, byte for byte as before. */
export const CANVAS_FILE_FORMAT_TOURS = "canvas-state/2";
export const STORE_FILE_FORMAT = "canvas-store/1";
export const PROJECT_FILE_FORMAT = "canvas-project/1";
/** Project and canvas ids, as in core/state (also the file and folder names, so no path can be smuggled in). */
export const KEY_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const ID_RE = /^[\w.:~-]{1,120}$/;
const PIN_RE = /^[\w.:-]{1,60}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype", "hasOwnProperty", "toString", "valueOf"]);
export const isKey = (v: unknown): v is string => typeof v === "string" && KEY_RE.test(v) && !RESERVED.has(v);

/** One answered command id, kept next to the data it changed. seq orders all ids of the store across files. */
export interface StoredDone { id: string; seq: number; fp: string; result: Result }

export interface CanvasFile { state: CanvasState; order: number | null; done: StoredDone[] }
/** The answer of a block import (block.import is not a core/state command: it changes the project's catalog). */
export type ImportResult =
  | { ok: true; kind: "block.import"; id: string; project: string; block: string; updated: boolean }
  | { ok: false; kind: "block.import"; id: string; reason: ImportRefusal; message: string };
export type ImportRefusal = "bad-command" | "unknown-project" | "id-reused" | "not-importable" | "invalid" | "conflict" | "storage"
  /** Applied (the block is in the project), but its answer could not be stored: send the same operation again. */
  | "unrecorded";
export interface StoredImport { id: string; seq: number; fp: string; result: ImportResult }

export interface StoreFile { order: number | null; done: StoredDone[]; imports: StoredImport[] }
export type Decoded<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const nat = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isPos = (v: unknown): v is Pos => isObj(v) && Object.keys(v).length === 2 && num(v.x) && num(v.y);
const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

function parse(text: string, where: string, errors: string[]): Record<string, unknown> | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { errors.push(`${where}: ${e instanceof Error ? e.message : String(e)}`); return null; }
  if (!isObj(raw)) { errors.push(`${where}: must be a JSON object`); return null; }
  return raw;
}

function unknownFields(where: string, o: Record<string, unknown>, allowed: readonly string[], errors: string[]): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) errors.push(`${where}: unknown field "${k}"`);
}

function decodeDone(where: string, v: unknown, errors: string[]): StoredDone[] {
  if (!Array.isArray(v)) { errors.push(`${where}.done: must be a list`); return []; }
  const out: StoredDone[] = [];
  v.forEach((d, i) => {
    const w = `${where}.done[${i}]`;
    if (!isObj(d)) return void errors.push(`${w}: must be an object`);
    unknownFields(w, d, ["id", "seq", "fp", "result"], errors);
    if (typeof d.id !== "string" || !ID_RE.test(d.id) || RESERVED.has(d.id)) return void errors.push(`${w}.id: not a command id`);
    if (!nat(d.seq)) return void errors.push(`${w}.seq: must be a whole number`);
    if (typeof d.fp !== "string") return void errors.push(`${w}.fp: must be a string`);
    const r = d.result;
    if (!isObj(r) || typeof r.ok !== "boolean" || typeof r.kind !== "string" || r.id !== d.id) return void errors.push(`${w}.result: must be the answer of ${d.id}`);
    out.push({ id: d.id, seq: d.seq, fp: d.fp, result: r as unknown as Result });
  });
  return out;
}

/** A canvas file. blocks: the project's block ids; a placement of any other block is an error, never dropped. */
export function decodeCanvasFile(text: string, where: string, expectId: string, blocks: ReadonlySet<string>): Decoded<CanvasFile> {
  const errors: string[] = [];
  const raw = parse(text, where, errors);
  if (!raw) return { ok: false, errors };
  const v2 = raw.format === CANVAS_FILE_FORMAT_TOURS;
  unknownFields(where, raw, ["format", "id", "title", "order", "rev", "placements", "pins", "remembered", "imported", ...(v2 ? ["tours"] : []), "done"], errors);
  if (raw.format !== CANVAS_FILE_FORMAT && !v2) errors.push(`${where}.format: expected "${CANVAS_FILE_FORMAT}" or "${CANVAS_FILE_FORMAT_TOURS}", got ${JSON.stringify(raw.format)}`);
  if (raw.id !== expectId) errors.push(`${where}.id: must be "${expectId}" (the file name), got ${JSON.stringify(raw.id)}`);
  if (typeof raw.title !== "string" || !raw.title.trim()) errors.push(`${where}.title: a canvas needs a name`);
  if (raw.order !== undefined && !nat(raw.order)) errors.push(`${where}.order: must be a whole number`);
  if (!nat(raw.rev)) errors.push(`${where}.rev: must be a whole number`);

  const placements: Record<string, Placement> = {};
  if (!Array.isArray(raw.placements)) errors.push(`${where}.placements: must be a list`);
  else raw.placements.forEach((p, i) => {
    const w = `${where}.placements[${i}]`;
    const pl: unknown = typeof p === "string" ? { block: p } : p;
    if (!isObj(pl)) return void errors.push(`${w}: must be "C1" or { "block", "x", "y" }`);
    unknownFields(w, pl, ["block", "x", "y"], errors);
    if (typeof pl.block !== "string" || !blocks.has(pl.block)) return void errors.push(`${w}: ${JSON.stringify(pl.block)} is not a block of this project`);
    if (own(placements, pl.block)) return void errors.push(`${w}: ${pl.block} is placed twice`);
    const hasX = pl.x !== undefined, hasY = pl.y !== undefined;
    if (hasX !== hasY || (hasX && !(num(pl.x) && num(pl.y)))) return void errors.push(`${w}: give both "x" and "y" as numbers, or neither`);
    placements[pl.block] = { manual: hasX ? { x: pl.x as number, y: pl.y as number } : null };
  });

  const pins: Pin[] = [];
  if (!Array.isArray(raw.pins)) errors.push(`${where}.pins: must be a list`);
  else raw.pins.forEach((p, i) => {
    const w = `${where}.pins[${i}]`;
    if (!isObj(p)) return void errors.push(`${w}: must be an object`);
    unknownFields(w, p, ["id", "n", "x", "y", "note"], errors);
    if (typeof p.id !== "string" || !PIN_RE.test(p.id) || RESERVED.has(p.id)) return void errors.push(`${w}.id: not a pin id`);
    if (pins.some(q => q.id === p.id)) return void errors.push(`${w}.id: duplicate pin ${p.id}`);
    if (!Number.isInteger(p.n) || (p.n as number) < 1 || !num(p.x) || !num(p.y) || typeof p.note !== "string") return void errors.push(`${w}: needs "n" ≥ 1, numeric "x", "y" and a "note"`);
    pins.push({ id: p.id, n: p.n as number, x: p.x, y: p.y, note: p.note });
  });

  const remembered: Record<string, Pos> = {};
  if (!isObj(raw.remembered)) errors.push(`${where}.remembered: must be { "C1": { "x", "y" } }`);
  else for (const [b, p] of Object.entries(raw.remembered)) {
    if (RESERVED.has(b) || !isPos(p)) errors.push(`${where}.remembered.${b}: must be { "x", "y" }`);
    else remembered[b] = { x: p.x, y: p.y };
  }
  if (typeof raw.imported !== "boolean") errors.push(`${where}.imported: must be true or false`);
  // Tours: only in canvas-state/2. Their shape and their blocks are checked; lines are not (they need the code,
  // and a file is read whole even when the code cannot be read: nothing of a tour is dropped).
  const tours: Tour[] = [];
  if (v2) {
    // "/2 ⇔ the canvas has tours": the encoder never writes an empty list, and the decoder does not accept one.
    if (!Array.isArray(raw.tours) || !raw.tours.length) errors.push(`${where}.tours: must be a non-empty list (a canvas without tours is "${CANVAS_FILE_FORMAT}")`);
    else raw.tours.forEach((t, i) => {
      const w = `${where}.tours[${i}]`;
      const e = checkTour(t, w);
      if (e.length) return void errors.push(...e);
      const tour = t as Tour;
      if (tours.some(x => x.id === tour.id)) return void errors.push(`${w}.id: duplicate tour ${tour.id}`);
      tour.steps.forEach((s, k) => { if (!blocks.has(s.block)) errors.push(`${w}.steps[${k}].block: ${JSON.stringify(s.block)} is not a block of this project`); });
      tours.push(cleanTour(tour));
    });
  }
  const done = decodeDone(where, raw.done, errors);

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      state: { rev: raw.rev as number, title: (raw.title as string), placements, pins, remembered, imported: raw.imported as boolean, tours },
      order: raw.order === undefined ? null : (raw.order as number),
      done,
    },
  };
}

export function encodeCanvasFile(id: string, c: CanvasState, order: number | null, done: readonly StoredDone[]): string {
  const placements = Object.entries(c.placements).map(([block, p]) => (p.manual ? { block, x: p.manual.x, y: p.manual.y } : block));
  const tours = toursOf(c);
  return JSON.stringify({
    format: tours.length ? CANVAS_FILE_FORMAT_TOURS : CANVAS_FILE_FORMAT, id, title: c.title, ...(order === null ? {} : { order }), rev: c.rev,
    placements, pins: c.pins, remembered: c.remembered, imported: c.imported, ...(tours.length ? { tours } : {}), done,
  }, null, 2) + "\n";
}

export function decodeStoreFile(text: string, where: string): Decoded<StoreFile> {
  const errors: string[] = [];
  const raw = parse(text, where, errors);
  if (!raw) return { ok: false, errors };
  unknownFields(where, raw, ["format", "order", "done", "imports"], errors);
  if (raw.format !== STORE_FILE_FORMAT) errors.push(`${where}.format: expected "${STORE_FILE_FORMAT}", got ${JSON.stringify(raw.format)}`);
  if (raw.order !== undefined && !nat(raw.order)) errors.push(`${where}.order: must be a whole number`);
  const done = decodeDone(where, raw.done, errors);
  const imports: StoredImport[] = [];
  if (raw.imports !== undefined) {
    if (!Array.isArray(raw.imports)) errors.push(`${where}.imports: must be a list`);
    else raw.imports.forEach((d, i) => {
      const w = `${where}.imports[${i}]`;
      if (!isObj(d) || typeof d.id !== "string" || !ID_RE.test(d.id) || !nat(d.seq) || typeof d.fp !== "string") return void errors.push(`${w}: must be { "id", "seq", "fp", "result" }`);
      const r = d.result;
      if (!isObj(r) || typeof r.ok !== "boolean" || r.kind !== "block.import" || r.id !== d.id) return void errors.push(`${w}.result: must be the answer of ${d.id}`);
      imports.push({ id: d.id, seq: d.seq as number, fp: d.fp, result: r as unknown as ImportResult });
    });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { order: raw.order === undefined ? null : (raw.order as number), done, imports } };
}

export function encodeStoreFile(order: number | null, done: readonly StoredDone[], imports: readonly StoredImport[] = []): string {
  return JSON.stringify({ format: STORE_FILE_FORMAT, ...(order === null ? {} : { order }), done, ...(imports.length ? { imports } : {}) }, null, 2) + "\n";
}

/** project.json of a project made by project.create: a name and no canvases yet (canvas files add them). */
export function encodeNewProject(id: string, title: string): string {
  return JSON.stringify({ format: PROJECT_FILE_FORMAT, id, title, canvases: [] }, null, 2) + "\n";
}
