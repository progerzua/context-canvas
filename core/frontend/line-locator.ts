// Where the targets of an address are in a mounted block: its visible line rows, the chips links start from and the
// tags they leave on lines. DOM lookup only: the address itself is core/state/address.ts (parsed once, before the DOM),
// the coordinates are measure.ts and arrows.ts, which ask here and compute nothing about addresses.
//
// A side-aware Diff block has two numberings (base / head) and a context row with two addresses. Its index
// (gid, side, n) → rowId, keyed by lineKey of core/state/address.ts, resolves diff rows by data-row="<rowId>"
// (never data-line).
//
// A chip's data-ref stays as its author wrote it ("C3:10-10", " C3:10", "D1:base:121-121"). A target carries both:
// that text, which is the identity of its own chip (where its arrow starts, where the way back lands), and the
// canonical address ("C3:10", "D1:base:121"). A line tag carries its chip's text too (a click on it finds its own
// arrow); tags and every chip naming the same address are matched by that address.
import { formatWritten, lineKey, readReference, type Side } from "../state/dist/address.js";
import type { BlockData } from "./pure/types.js";

// Side-qualified reference text (D1:base:121, ns/D1:head:120-122) until core/state/address.ts parses side grammar.
const SIDE_REF_RE = /^((?:[a-z][a-z0-9_-]*\/)?[A-Z]\d+):(base|head):(\d+)(?:-(\d+))?$/;

function readSideKey(text: string): string | null {
  const m = text.trim().match(SIDE_REF_RE);
  if (!m) return null;
  const block = m[1]!;
  const side = m[2]!;
  const a = +m[3]!;
  const b = m[4] === undefined ? a : +m[4]!;
  return `${block}:${side}:${a === b ? a : `${a}-${b}`}`;
}

/** The canonical address a data-ref names ("C3:10-10" → "C3:10", "D1:base:121-121" → "D1:base:121"), or null. */
export function refKey(text: string | null | undefined): string | null {
  if (typeof text !== "string") return null;
  const side = readSideKey(text);
  if (side) return side;
  const w = readReference(text);
  return w ? formatWritten(w) : null;
}

/** Whether two data-ref texts name the same address (never merges base with head). */
export function sameRef(x: string | null | undefined, y: string | null | undefined): boolean {
  const k = refKey(x);
  return k !== null && k === refKey(y);
}

/**
 * Build the (gid, side, n) → rowId index for every Diff block in PageData, keyed by lineKey(gid, side, n).
 * Context rows receive two keys pointing to one rowId; base/head replacements receive two distinct rowIds.
 */
export function buildRowIndex(blocks: readonly BlockData[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const b of blocks) {
    if (b.kind !== "diff") continue;
    for (const h of b.hunks) {
      for (const r of h.rows) {
        if (r.base !== null) index.set(lineKey(b.id, "base", r.base), r.rowId);
        if (r.head !== null) index.set(lineKey(b.id, "head", r.head), r.rowId);
      }
    }
  }
  return index;
}

/** The Diff row element of a block whose data-row equals rowId, or null. */
export function rowEl(block: HTMLElement | undefined, rowId: string): HTMLElement | null {
  if (!block) return null;
  return [...block.querySelectorAll<HTMLElement>("[data-row]")].find(el => el.dataset.row === rowId) ?? null;
}

/**
 * The element of line n of a block:
 * - For a side-aware Diff address (`side` set): looks up rowId via rowIndex[(gid, side, n)] and finds data-row.
 * - For Code/Text (`side` omitted): finds data-line="n".
 */
export function lineEl(
  block: HTMLElement | undefined,
  n: number,
  side?: Side,
  rowIndex?: ReadonlyMap<string, string>,
  blockId?: string,
): HTMLElement | null {
  if (!block) return null;
  if (side) {
    const gid = blockId || block.dataset.block || block.id.slice(2);
    const rowId = rowIndex?.get(lineKey(gid, side, n));
    return rowId ? rowEl(block, rowId) : null;
  }
  return block.querySelector<HTMLElement>(`[data-line="${n}"]`) ?? null;
}

/** Every line row (.ln) of a block, in document order, with its data-line (Code/Text) or data-row (Diff). */
export function lineRows(block: HTMLElement): { row: HTMLElement; line: string | null; rowId: string | null }[] {
  return [...block.querySelectorAll<HTMLElement>(".ln")].map(row => ({
    row,
    line: row.dataset.line ?? null,
    rowId: row.dataset.row ?? null,
  }));
}

/**
 * The line rows (.ln) of a block whose number is in a..b, in document order.
 * For a Diff block (`side` set): resolves each n in a..b through rowIndex[(gid, side, n)] and matches data-row,
 * skipping foreign rows from the opposite side (e.g. head additions inside a base range).
 */
export function linesIn(
  block: HTMLElement,
  a: number,
  b: number,
  side?: Side,
  rowIndex?: ReadonlyMap<string, string>,
  blockId?: string,
): HTMLElement[] {
  if (side) {
    if (!rowIndex) return [];
    const gid = blockId || block.dataset.block || block.id.slice(2);
    const want = new Set<string>();
    for (let n = a; n <= b; n++) {
      const rowId = rowIndex.get(lineKey(gid, side, n));
      if (rowId) want.add(rowId);
    }
    if (!want.size) return [];
    const out: HTMLElement[] = [];
    for (const ln of block.querySelectorAll<HTMLElement>(".ln")) {
      const id = ln.dataset.row;
      if (id && want.has(id)) out.push(ln);
    }
    return out;
  }
  const out: HTMLElement[] = [];
  for (const ln of block.querySelectorAll<HTMLElement>(".ln")) {
    const n = +(ln.dataset.line || "0");
    if (n >= a && n <= b) out.push(ln);
  }
  return out;
}

/**
 * The chip an arrow starts from: the first element of a block whose data-ref is exactly ref, as written. Two chips
 * writing one address differently ("C1:2-2", "C1:2" or "D1:base:121-121", "D1:base:121") are two anchors; the same
 * text twice shares the first.
 */
export function refAnchor(block: HTMLElement | undefined, ref: string): HTMLElement | null {
  return block ? [...block.querySelectorAll<HTMLElement>("[data-ref]")].find(el => el.dataset.ref === ref) ?? null : null;
}

/** Every link chip (.ref) of a block whose data-ref names the address ref. */
export function refChips(block: HTMLElement, ref: string): HTMLElement[] {
  return [...block.querySelectorAll<HTMLElement>(".ref")].filter(c => sameRef(c.dataset.ref, ref));
}

/** The tags a link from block `from` to the address ref leaves on the lines of a target block. */
export function tagsFor(block: HTMLElement, from: string, ref: string): HTMLElement[] {
  return [...block.querySelectorAll<HTMLElement>(`.tag[data-t="${from}"]`)].filter(tag => sameRef(tag.dataset.ref, ref));
}
