// The reading place of a Sequential article, as numbers: which item is at the top of the panel and how far its top
// is from the panel's top, and the scroll position that puts it back there. No DOM: the article measures, this
// decides. Offsets are in CSS pixels; an item's top is measured from the start of the scrolled content.

export interface ItemBox { key: string; top: number; height: number }

/** The item the reader is at: the first one whose bottom is below the panel's top. offset = its top − scrollTop. */
export function visibleAnchor(boxes: readonly ItemBox[], scrollTop: number): { key: string; offset: number } | null {
  for (const b of boxes) if (b.top + b.height > scrollTop) return { key: b.key, offset: b.top - scrollTop };
  const last = boxes[boxes.length - 1];
  return last ? { key: last.key, offset: last.top - scrollTop } : null;
}

/** The scroll position that puts an item's top at offset from the panel's top, within what can be scrolled. */
export function scrollFor(top: number, offset: number, scrollHeight: number, clientHeight: number): number {
  const max = Math.max(0, scrollHeight - clientHeight);
  return Math.min(max, Math.max(0, Math.round(top - offset)));
}

/**
 * One restoration of a reading place after the article was rebuilt. It is applied again while the content still
 * changes size (material that loads late), and stops for good on the reader's own scrolling, or once the layout has
 * been quiet for quietMs with no material still loading.
 */
export type RestoreStep =
  | { kind: "scroll"; to: number }
  | { kind: "wait" }
  | { kind: "done"; reason: "settled" | "reader" | "gone" | "start" };

export interface RestoreInput {
  /** The item's top now, or null when it is not in the article. */
  top: number | null;
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
  /** Material still loading in the article. */
  pending: number;
  /** Milliseconds since the content last changed size. */
  quietFor: number;
}

export class Restore {
  private over: RestoreStep | null = null;
  constructor(readonly key: string | null, readonly offset: number, readonly quietMs = 800) {}

  get finished(): boolean { return this.over !== null; }

  /** The reader scrolled, pressed a scrolling key, or touched the panel: their place wins from now on. */
  reader(): RestoreStep { return (this.over ??= { kind: "done", reason: "reader" }); }

  /** What to do with the current measurements. */
  step(m: RestoreInput): RestoreStep {
    if (this.over) return this.over;
    if (this.key === null) {
      this.over = { kind: "done", reason: "start" };
      return m.scrollTop !== 0 ? { kind: "scroll", to: 0 } : this.over;
    }
    if (m.top === null) return (this.over = { kind: "done", reason: "gone" });
    const to = scrollFor(m.top, this.offset, m.scrollHeight, m.clientHeight);
    if (to !== Math.round(m.scrollTop)) return { kind: "scroll", to };
    // In place (or as near as the end of the content allows). Wait while something can still move it: material
    // loading, or the content still changing size.
    if (m.pending > 0 || m.quietFor < this.quietMs) return { kind: "wait" };
    return (this.over = { kind: "done", reason: "settled" });
  }
}

/** Keys that scroll a panel: the reader's own move, which a restoration must never fight. */
export const SCROLL_KEYS: ReadonlySet<string> = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);
