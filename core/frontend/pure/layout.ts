// Pure canvas layout algorithms: general automatic rules, author-specified arrange (rows, columns,
// near lanes with cluster packing), and free-space placement for newly added blocks/groups.
// No DOM, no globals; takes measured BlockMeasure values and returns new position maps.
import { FREE_GAP, meets, rectOf } from "./geometry.js";
import type {
  ArrangeData,
  BlockData,
  BlockMeasure,
  GroupData,
  Pos,
  Rect,
  TargetRef,
} from "./types.js";
import { targetY } from "./wires.js";

export interface LayoutInput {
  blocks: readonly BlockData[];
  targets: readonly TargetRef[];
  groups: Readonly<Record<string, GroupData>>;
  arrange: ArrangeData | null;
  metrics: Readonly<Record<string, BlockMeasure>>;
  live: ReadonlySet<string>;
}

export interface LaneItem {
  id: string;
  want: number;
  anchor: number;
}

export interface PlaceFreshOptions {
  blocksById: Readonly<Record<string, BlockData>>;
  metrics: Readonly<Record<string, BlockMeasure>>;
  live: ReadonlySet<string>;
  stored: Readonly<Record<string, Pos>> | null | undefined;
  bakedLayout: Readonly<Record<string, Pos>> | null | undefined;
  only?: readonly string[] | undefined;
}

export function copyPositions(o: Readonly<Record<string, Pos>> | null | undefined): Record<string, Pos> {
  const out: Record<string, Pos> = {};
  if (!o) return out;
  for (const [k, p] of Object.entries(o)) out[k] = { x: p.x, y: p.y };
  return out;
}

function groupPlace(groups: Readonly<Record<string, GroupData>>, g: string): string {
  return groups[g]?.place || "auto";
}

/**
 * Stack a lane's blocks without overlap while keeping each as close as possible to its line.
 * Colliding blocks form a cluster centred on their desired positions; touching clusters merge.
 * Never places any block above `top`. Pure: does not mutate `items`.
 */
export function packLane(
  items: readonly LaneItem[],
  top: number,
  heightOf: (id: string) => number,
  gap = 40,
): Record<string, number> {
  const sorted = [...items].sort((a, b) => a.anchor - b.anchor);
  const clusters: { items: LaneItem[]; h: number; y: number }[] = [];
  for (const it of sorted) {
    clusters.push({ items: [it], h: heightOf(it.id) + gap, y: Math.max(top, it.want) });
    while (clusters.length > 1) {
      const b = clusters[clusters.length - 1]!;
      const a = clusters[clusters.length - 2]!;
      if (a.y + a.h <= b.y) break;
      const merged = { items: [...a.items, ...b.items], h: a.h + b.h, y: top };
      let off = 0;
      let sum = 0;
      for (const x of merged.items) {
        sum += x.want - off;
        off += heightOf(x.id) + gap;
      }
      merged.y = Math.max(top, sum / merged.items.length);
      clusters.splice(-2, 2, merged);
    }
  }
  const out: Record<string, number> = {};
  for (const c of clusters) {
    let y = c.y;
    for (const it of c.items) {
      out[it.id] = y;
      y += heightOf(it.id) + gap;
    }
  }
  return out;
}

/**
 * General automatic layout rules (no block ids hardcoded):
 * explanations in rows on top, row/auto groups under them, code in columns with ungrouped comments
 * in lanes between columns, left/right side groups beside everything, any remaining blocks at bottom.
 */
export function autoRules(input: LayoutInput, skip: Readonly<Record<string, unknown>> = {}): Record<string, Pos> {
  const { blocks, targets, groups, metrics, live } = input;
  const W = (id: string): number => metrics[id]?.w ?? 0;
  const H = (id: string): number => metrics[id]?.h ?? 0;
  const P: Record<string, Pos> = {};
  const GAP = 60;
  const ROW_W = 2600;
  const MAX_COL = 2400;
  const COL_GAP = 70;

  const place = (id: string, x: number, y: number): void => {
    P[id] = { x, y };
  };
  const ids = (pred: (b: BlockData) => boolean): string[] =>
    blocks
      .filter(pred)
      .map(b => b.id)
      .filter(id => live.has(id) && !skip[id]);

  const row = (list: readonly string[], y0: number): number => {
    let x = 0;
    let y = y0;
    let h = 0;
    for (const id of list) {
      if (x > 0 && x + W(id) > ROW_W) {
        y += h + GAP;
        x = 0;
        h = 0;
      }
      place(id, x, y);
      x += W(id) + GAP;
      h = Math.max(h, H(id));
    }
    return list.length ? y + h : y0;
  };

  let bottom = row(ids(b => !b.group && b.kind === "explain"), 0);
  let any = bottom > 0;
  for (const g of Object.keys(groups)) {
    if (!["row", "auto"].includes(groupPlace(groups, g))) continue;
    const list = ids(b => b.group === g);
    if (!list.length) continue;
    bottom = row(list, any ? bottom + 120 : 0);
    any = true;
  }
  const top = any ? bottom + 180 : 0;

  const cols: string[][] = [];
  let cur: string[] = [];
  let colH = 0;
  for (const id of ids(b => !b.group && (b.kind === "code" || b.kind === "diff"))) {
    if (cur.length && colH + H(id) > MAX_COL) {
      cols.push(cur);
      cur = [];
      colH = 0;
    }
    cur.push(id);
    colH += H(id) + COL_GAP;
  }
  if (cur.length) cols.push(cur);
  for (const g of Object.keys(groups)) {
    if (groupPlace(groups, g) === "column") {
      const list = ids(b => b.group === g);
      if (list.length) cols.push(list);
    }
  }

  const comments = ids(b => !b.group && b.kind === "comment");
  if (!cols.length) {
    row(comments, top);
  } else {
    const MIN_LANE = 460;
    const PAD = 110;
    const colW = cols.map(list => Math.max(...list.map(W)));
    cols.forEach(list => {
      let y = top;
      for (const id of list) {
        place(id, 0, y);
        y += H(id) + COL_GAP;
      }
    });
    const colOf: Record<string, number> = {};
    cols.forEach((list, i) => list.forEach(id => (colOf[id] = i)));
    const lanes: { x: number; items: { id: string; want: number }[] }[] = cols.map(() => ({ x: 0, items: [] }));

    for (const id of comments) {
      const ts = targets.filter(t => t.from === id && !t.whole && colOf[t.block] !== undefined);
      let lane = lanes.length - 1;
      let want = top;
      if (ts.length) {
        const cost = (li: number): number =>
          ts.reduce((s, t) => {
            const c = colOf[t.block]!;
            return s + (c <= li ? li - c : c - li - 1);
          }, 0);
        lane = [...lanes.keys()].reduce(
          (best, li) =>
            cost(li) < cost(best) ||
            (cost(li) === cost(best) && lanes[li]!.items.length < lanes[best]!.items.length)
              ? li
              : best,
          0,
        );
        want =
          ts.reduce((s, t) => s + targetY(t, P[t.block]!, metrics[t.block]?.lines, metrics[t.block]?.sideLines), 0) / ts.length -
          H(id) / 2;
      }
      lanes[lane]!.items.push({ id, want });
    }

    let x = 0;
    cols.forEach((list, i) => {
      for (const id of list) P[id]!.x = x;
      const lane = lanes[i]!;
      lane.x = x + colW[i]! + PAD;
      const laneW = Math.max(MIN_LANE, ...lane.items.map(it => W(it.id)));
      x = lane.x + laneW + PAD;
    });
    for (const ln of lanes) {
      ln.items.sort((a, b) => a.want - b.want);
      let floor = top;
      for (const it of ln.items) {
        const y = Math.max(floor, it.want);
        place(it.id, ln.x, y);
        floor = y + H(it.id) + 40;
      }
    }
  }

  const placedEntries = (): [string, Pos][] => Object.entries(P);
  for (const g of Object.keys(groups)) {
    const side = groupPlace(groups, g);
    if (side !== "left" && side !== "right") continue;
    const list = ids(b => b.group === g);
    if (!list.length) continue;
    const ps = placedEntries();
    const wMax = Math.max(...list.map(W));
    const x = !ps.length
      ? 0
      : side === "left"
        ? Math.min(...ps.map(([, p]) => p.x)) - 240 - wMax
        : Math.max(...ps.map(([id, p]) => p.x + W(id))) + 240;
    let y = 0;
    for (const id of list) {
      place(id, side === "left" ? x + wMax - W(id) : x, y);
      y += H(id) + COL_GAP;
    }
  }

  const rest = blocks
    .map(b => b.id)
    .filter(id => live.has(id) && !P[id] && !skip[id]);
  if (rest.length) {
    const yMax = Math.max(0, ...placedEntries().map(([id, p]) => p.y + H(id)));
    row(rest, yMax + 180);
  }
  return P;
}

/**
 * Author-declared `arrange` layout: rows on top, columns underneath, and `near` blocks packed
 * into lanes right of their target column around their anchor lines.
 */
export function arrangeLayout(input: LayoutInput): Record<string, Pos> {
  const A = input.arrange;
  if (!A) return {};
  const { metrics, live } = input;
  const W = (id: string): number => metrics[id]?.w ?? 0;
  const H = (id: string): number => metrics[id]?.h ?? 0;
  const P: Record<string, Pos> = {};
  const GAP = 60;
  const COL_GAP = 70;
  const PAD = 110;
  const place = (id: string, x: number, y: number): void => {
    P[id] = { x, y };
  };

  let y = 0;
  for (const row of A.rows) {
    const list = row.filter(id => live.has(id));
    if (!list.length) continue;
    let x = 0;
    let h = 0;
    for (const id of list) {
      place(id, x, y);
      x += W(id) + GAP;
      h = Math.max(h, H(id));
    }
    y += h + 120;
  }
  const top = y ? y + 60 : 0;
  const cols = A.columns.map(c => c.filter(id => live.has(id))).filter(c => c.length);
  cols.forEach(list => {
    let yy = top;
    for (const id of list) {
      place(id, 0, yy);
      yy += H(id) + COL_GAP;
    }
  });

  const colOf: Record<string, number> = {};
  cols.forEach((list, i) => list.forEach(id => (colOf[id] = i)));
  const lanes: { x: number; items: LaneItem[] }[] = cols.map(() => ({ x: 0, items: [] }));

  for (const n of A.near) {
    const colIdx = colOf[n.block];
    if (!live.has(n.id) || colIdx === undefined) continue;
    const targetPos = P[n.block];
    if (!targetPos) continue;
    const anchor =
      n.a === undefined
        ? targetPos.y
        : targetY({ whole: false, ...(n.side ? { side: n.side } : {}), a: n.a, b: n.b ?? n.a }, targetPos, metrics[n.block]?.lines, metrics[n.block]?.sideLines);
    const want = n.a === undefined ? anchor : anchor - H(n.id) / 2;
    lanes[colIdx]!.items.push({ id: n.id, want, anchor });
  }

  let x = 0;
  cols.forEach((list, i) => {
    const cw = Math.max(...list.map(W));
    for (const id of list) P[id]!.x = x;
    const lane = lanes[i]!;
    lane.x = x + cw + PAD;
    x = lane.items.length
      ? lane.x + Math.max(...lane.items.map(it => W(it.id))) + PAD
      : x + cw + PAD;
  });

  for (const ln of lanes) {
    const ys = packLane(ln.items, top, H);
    for (const [id, yy] of Object.entries(ys)) place(id, ln.x, yy);
  }
  return P;
}

/** Arrange part first; any blocks not mentioned in `arrange` follow general rules below it. */
export function autoLayout(input: LayoutInput): Record<string, Pos> {
  if (!input.arrange) return autoRules(input);
  const P = arrangeLayout(input);
  const R = autoRules(input, P);
  const ids = Object.keys(R);
  if (ids.length && Object.keys(P).length) {
    const H = (id: string): number => input.metrics[id]?.h ?? 0;
    const bottom = Math.max(...Object.keys(P).map(id => P[id]!.y + H(id)));
    const dy = bottom + 300 - Math.min(...ids.map(id => R[id]!.y));
    for (const id of ids) R[id] = { x: R[id]!.x, y: R[id]!.y + dy };
  }
  return { ...P, ...R };
}

/**
 * Move unplaced/fresh blocks (a group as one piece, single blocks alone) onto the nearest free
 * spot on an 80 px ring grid without moving blocks the reader already placed. Pure: returns a new map.
 */
export function placeFresh(
  current: Readonly<Record<string, Pos>>,
  opts: PlaceFreshOptions,
): Record<string, Pos> {
  const out = copyPositions(current);
  const { blocksById, metrics, live, stored, bakedLayout, only } = opts;
  if (!only && !stored && !bakedLayout) return out;
  const ids = Object.keys(out).filter(id => live.has(id));
  const isFresh = only
    ? (id: string) => only.includes(id)
    : (id: string) => !(stored && stored[id]) && !(bakedLayout && bakedLayout[id]);

  const rect = (id: string): Rect => {
    const p = out[id]!;
    const m = metrics[id] ?? { w: 0, h: 0 };
    return rectOf(p, m);
  };
  const taken: Rect[] = ids.filter(id => !isFresh(id)).map(rect);
  if (!taken.length) return out;

  const units = new Map<string, string[]>();
  for (const id of ids.filter(isFresh)) {
    const g = !only && blocksById[id]?.group;
    const key = g ? "group " + g.split(" ")[0] : "block " + id;
    const list = units.get(key) ?? [];
    list.push(id);
    units.set(key, list);
  }

  for (const unit of units.values()) {
    const rs = unit.map(rect);
    const free = (dx: number, dy: number): boolean =>
      rs.every(r =>
        taken.every(t => !meets({ x0: r.x0 + dx, y0: r.y0 + dy, x1: r.x1 + dx, y1: r.y1 + dy }, t, FREE_GAP)),
      );
    let best: [number, number] | null = free(0, 0) ? [0, 0] : null;
    for (let ring = 1; !best && ring <= 60; ring++) {
      let d0 = Infinity;
      for (let i = -ring; i <= ring; i++) {
        for (const [a, b] of [
          [i, -ring],
          [i, ring],
          [-ring, i],
          [ring, i],
        ] as const) {
          const d = Math.hypot(a, b);
          if (d < d0 && free(a * 80, b * 80)) {
            best = [a * 80, b * 80];
            d0 = d;
          }
        }
      }
    }
    if (!best) {
      best = [Math.min(...taken.map(t => t.x0)) - 4 * FREE_GAP - Math.max(...rs.map(r => r.x1)), 0];
    }
    for (const id of unit) {
      const p = out[id]!;
      out[id] = { x: p.x + best[0], y: p.y + best[1] };
    }
    taken.push(...unit.map(rect));
  }
  return out;
}
