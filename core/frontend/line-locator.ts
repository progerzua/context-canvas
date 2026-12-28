// Where the targets of an address are in a mounted block: its visible line rows, the chips links start from and the
// tags they leave on lines. DOM lookup only: the address itself is core/state/address.ts (parsed once, before the DOM),
// the coordinates are measure.ts and arrows.ts, which ask here and compute nothing about addresses.
//
// A side-aware block (a future diff) has two numberings and a context row with two addresses. Its index
// (gid, side, n) → row, keyed by lineKey of core/state/address.ts, belongs here, next to lineEl and linesIn.
//
// A chip's data-ref stays as its author wrote it ("C3:10-10", " C3:10"). A target carries both: that text, which is
// the identity of its own chip (where its arrow starts, where the way back lands), and the canonical address
// ("C3:10"). A line tag carries its chip's text too (a click on it finds its own arrow); tags and every chip naming
// the same address are matched by that address.
import { formatWritten, readReference } from "../state/dist/address.js";

/** The canonical address a data-ref names ("C3:10-10" and " C3:10" → "C3:10"), or null when it names none. */
export function refKey(text: string | null | undefined): string | null {
  const w = typeof text === "string" ? readReference(text) : null;
  return w ? formatWritten(w) : null;
}

/** Whether two data-ref texts name the same address. */
export function sameRef(x: string | null | undefined, y: string | null | undefined): boolean {
  const k = refKey(x);
  return k !== null && k === refKey(y);
}

/** The element of line n of a block (any element marked data-line="n"), or null. */
export function lineEl(block: HTMLElement | undefined, n: number): HTMLElement | null {
  return block?.querySelector<HTMLElement>(`[data-line="${n}"]`) ?? null;
}

/** Every line row (.ln) of a block, in document order, with its line number as written (data-line). */
export function lineRows(block: HTMLElement): { row: HTMLElement; line: string | null }[] {
  return [...block.querySelectorAll<HTMLElement>(".ln")].map(row => ({ row, line: row.dataset.line ?? null }));
}

/** The line rows (.ln) of a block whose number is in a..b, in document order. */
export function linesIn(block: HTMLElement, a: number, b: number): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const ln of block.querySelectorAll<HTMLElement>(".ln")) {
    const n = +(ln.dataset.line || "0");
    if (n >= a && n <= b) out.push(ln);
  }
  return out;
}

/**
 * The chip an arrow starts from: the first element of a block whose data-ref is exactly ref, as written. Two chips
 * writing one address differently ("C1:2-2", "C1:2") are two anchors; the same text twice shares the first.
 */
export function refAnchor(block: HTMLElement | undefined, ref: string): HTMLElement | null {
  return block ? [...block.querySelectorAll<HTMLElement>("[data-ref]")].find(el => el.dataset.ref === ref) ?? null : null;
}

/** Every link chip (.ref) of a block whose data-ref names the address ref ("C3:10" and "C3:10-10" are both C3:10). */
export function refChips(block: HTMLElement, ref: string): HTMLElement[] {
  return [...block.querySelectorAll<HTMLElement>(".ref")].filter(c => sameRef(c.dataset.ref, ref));
}

/** The tags a link from block `from` to the address ref leaves on the lines of a target block. */
export function tagsFor(block: HTMLElement, from: string, ref: string): HTMLElement[] {
  return [...block.querySelectorAll<HTMLElement>(`.tag[data-t="${from}"]`)].filter(tag => sameRef(tag.dataset.ref, ref));
}
