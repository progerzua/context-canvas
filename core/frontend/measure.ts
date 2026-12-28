// DOM measurement adapter: the single place that reads offsetWidth/offsetHeight/offsetTop from
// rendered block elements and turns them into pure BlockMeasure value objects for layout & wires.
// Geometry only: which element is line n (or side+n rowId) or a chip is line-locator.ts.
import type { Side } from "../state/dist/address.js";
import type { ArrangeData, BlockMeasure, LineBox, TargetRef } from "./pure/types.js";
import { lineEl, refAnchor } from "./line-locator.js";

export function relTop(el: HTMLElement | null, block: HTMLElement): number {
  let y = 0;
  let cur = el;
  while (cur && cur !== block) {
    y += cur.offsetTop;
    cur = cur.offsetParent as HTMLElement | null;
  }
  return y;
}

export interface CanvasMeasurer {
  clear(): void;
  width(id: string): number;
  height(id: string): number;
  lineBox(id: string, line: number, side?: Side): LineBox;
  chipOffset(id: string, ref: string): number | null;
  measureAll(
    liveIds: Iterable<string>,
    targets: readonly TargetRef[],
    arrange?: ArrangeData | null,
  ): Record<string, BlockMeasure>;
}

export function createMeasurer(
  els: Readonly<Record<string, HTMLElement>>,
  rowIndex?: ReadonlyMap<string, string>,
): CanvasMeasurer {
  const lineCache = new Map<string, LineBox>();

  const clear = (): void => {
    lineCache.clear();
  };

  const width = (id: string): number => els[id]?.offsetWidth ?? 0;
  const height = (id: string): number => els[id]?.offsetHeight ?? 0;

  const lineBox = (id: string, line: number, side?: Side): LineBox => {
    const key = side ? `${id}:${side}:${line}` : `${id}:${line}`;
    const cached = lineCache.get(key);
    if (cached) return cached;
    const block = els[id];
    const ln = lineEl(block, line, side, rowIndex, id);
    const box: LineBox = block && ln ? { top: relTop(ln, block), h: ln.offsetHeight } : { top: 0, h: 0 };
    lineCache.set(key, box);
    return box;
  };

  const chipOffset = (id: string, ref: string): number | null => {
    const block = els[id];
    if (!block) return null;
    const chip = refAnchor(block, ref);
    if (!chip) return null;
    return relTop(chip, block) + chip.offsetHeight / 2;
  };

  const measureAll = (
    liveIds: Iterable<string>,
    targets: readonly TargetRef[],
    arrange?: ArrangeData | null,
  ): Record<string, BlockMeasure> => {
    const liveSet = new Set(liveIds);
    const neededLines = new Map<string, Set<number>>();
    const neededSideLines = new Map<string, Map<string, { side: Side; n: number }>>();
    const neededChips = new Map<string, Set<string>>();

    const needLine = (block: string, n: number, side?: Side): void => {
      if (!liveSet.has(block)) return;
      if (side) {
        let m = neededSideLines.get(block);
        if (!m) {
          m = new Map();
          neededSideLines.set(block, m);
        }
        m.set(`${side}:${n}`, { side, n });
        return;
      }
      let s = neededLines.get(block);
      if (!s) {
        s = new Set();
        neededLines.set(block, s);
      }
      s.add(n);
    };

    for (const t of targets) {
      if (!liveSet.has(t.from) || !liveSet.has(t.block)) continue;
      let cs = neededChips.get(t.from);
      if (!cs) {
        cs = new Set();
        neededChips.set(t.from, cs);
      }
      cs.add(t.ref);
      if (!t.whole) {
        needLine(t.block, t.a, t.side);
        needLine(t.block, t.b, t.side);
      }
    }
    if (arrange) {
      for (const n of arrange.near) {
        if (n.a !== undefined) {
          needLine(n.block, n.a, n.side);
          needLine(n.block, n.b ?? n.a, n.side);
        }
      }
    }

    const out: Record<string, BlockMeasure> = {};
    for (const id of liveSet) {
      const m: BlockMeasure = { w: width(id), h: height(id) };
      const ls = neededLines.get(id);
      if (ls && ls.size) {
        const lines: Record<number, LineBox> = {};
        for (const n of ls) lines[n] = lineBox(id, n);
        m.lines = lines;
      }
      const sls = neededSideLines.get(id);
      if (sls && sls.size) {
        const sideLines: Record<string, LineBox> = {};
        for (const [k, { side, n }] of sls) sideLines[k] = lineBox(id, n, side);
        m.sideLines = sideLines;
      }
      const cs = neededChips.get(id);
      if (cs && cs.size) {
        const chips: Record<string, number> = {};
        for (const ref of cs) {
          const y = chipOffset(id, ref);
          if (y !== null) chips[ref] = y;
        }
        m.chips = chips;
      }
      out[id] = m;
    }
    return out;
  };

  return { clear, width, height, lineBox, chipOffset, measureAll };
}
