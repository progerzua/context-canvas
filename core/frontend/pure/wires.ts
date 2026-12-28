// Pure arrow geometry, SVG path generation, and arrow-end navigation helpers. No DOM, no globals.
import type { Side } from "../../state/dist/diff.js";
import type { ArrowEnd, ArrowSide, BlockData, BlockMeasure, LineBox, Pos, Rect, Size, TargetRef } from "./types.js";
import { rangeLabel } from "../../state/dist/address.js";

export interface WireGeometry {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  d: number;
  dir: 1 | -1;
  toRight: boolean;
}

/** World Y coordinate that an arrow points to on its target block (header for whole block, line midpoint otherwise). */
export function targetY(
  target: Pick<TargetRef, "whole"> & { side?: Side; a?: number; b?: number },
  blockPos: Pos,
  lines?: Readonly<Record<number, LineBox>>,
  sideLines?: Readonly<Record<string, LineBox>>,
): number {
  if (target.whole || target.a === undefined) return blockPos.y + 22;
  const a = target.side ? sideLines?.[`${target.side}:${target.a}`] : lines?.[target.a];
  const bNum = target.b ?? target.a;
  const b = target.side ? sideLines?.[`${target.side}:${bNum}`] : lines?.[bNum];
  if (!a || !b) return blockPos.y + 22;
  return blockPos.y + (a.top + b.top + b.h) / 2;
}

/** Compute endpoints and cubic-bezier handle offset for an arrow from `from` block to `to` block. */
export function computeWire(
  fromPos: Pos,
  fromSize: Size,
  fromChipOffsetY: number,
  toPos: Pos,
  toSize: Size,
  toY: number,
): WireGeometry {
  const y1 = fromPos.y + fromChipOffsetY;
  const cf = fromPos.x + fromSize.w / 2;
  const ct = toPos.x + toSize.w / 2;
  const toRight = ct > cf;
  const dir: 1 | -1 = toRight ? 1 : -1;
  const x1 = toRight ? fromPos.x + fromSize.w : fromPos.x;
  const x2 = toRight ? toPos.x - 3 : toPos.x + toSize.w + 3;
  const d = Math.max(60, Math.abs(x2 - x1) * 0.45) * dir;
  return { x1, y1, x2, y2: toY, d, dir, toRight };
}

/** Render one wire (dot, bezier curve, arrowhead, and wide invisible hit areas) as an SVG fragment. */
export function renderWireSvg(ti: number, author: string, g: WireGeometry, dimmed: boolean): string {
  const st = `--c:var(--au-${author})`;
  const dim = dimmed ? " dim" : "";
  const s = 10;
  return (
    `<circle cx="${g.x1}" cy="${g.y1}" r="4" class="wdot${dim}" style="${st}"/>` +
    `<path class="wire${dim}" style="${st}" d="M${g.x1},${g.y1} C${g.x1 + g.d},${g.y1} ${g.x2 - g.d},${g.y2} ${g.x2},${g.y2}"/>` +
    `<path class="wdot${dim}" style="${st}" d="M${g.x2},${g.y2} L${g.x2 - g.dir * s},${g.y2 - 0.55 * s} L${g.x2 - g.dir * s},${g.y2 + 0.55 * s} z"/>` +
    `<path class="hit" data-ti="${ti}" data-side="wire" d="M${g.x1},${g.y1} C${g.x1 + g.d},${g.y1} ${g.x2 - g.d},${g.y2} ${g.x2},${g.y2}"/>` +
    `<circle class="hitend" data-ti="${ti}" data-side="comment" cx="${g.x1}" cy="${g.y1}" r="14"/>` +
    `<circle class="hitend" data-ti="${ti}" data-side="code" cx="${g.x2 - g.dir * 5}" cy="${g.y2}" r="14"/>`
  );
}

/** Build the complete SVG inner markup for all arrows whose both ends are live on the canvas. */
export function buildWiresSvg(
  targets: readonly TargetRef[],
  live: (id: string) => boolean,
  pos: Readonly<Record<string, Pos>>,
  metrics: Readonly<Record<string, BlockMeasure>>,
  stepSet: ReadonlySet<string> | null,
): string {
  let svg = "";
  for (let ti = 0; ti < targets.length; ti++) {
    const t = targets[ti];
    if (!t || !live(t.from) || !live(t.block)) continue;
    const fp = pos[t.from];
    const tp = pos[t.block];
    const fm = metrics[t.from];
    const tm = metrics[t.block];
    if (!fp || !tp || !fm || !tm) continue;
    const chipY = fm.chips?.[t.ref] ?? 20;
    const y2 = targetY(t, tp, tm.lines, tm.sideLines);
    const geom = computeWire(fp, fm, chipY, tp, tm, y2);
    const dimmed = Boolean(stepSet && !(stepSet.has(t.from) && stepSet.has(t.block)));
    svg += renderWireSvg(ti, t.author, geom, dimmed);
  }
  return svg;
}

export function endOf(t: TargetRef, side: ArrowSide): ArrowEnd {
  if (side === "comment") return { kind: "comment", from: t.from, ref: t.ref, author: t.author };
  if (t.whole) return { kind: "block", block: t.block, author: t.author };
  return { kind: "code", block: t.block, ...(t.side ? { side: t.side } : {}), a: t.a, b: t.b, author: t.author };
}

export function endLabel(t: TargetRef, side: ArrowSide, fromKind: BlockData["kind"], english = false): string {
  if (english) {
    if (side === "comment") return `${fromKind === "comment" ? "comment" : "block"} ${t.from}`;
    if (t.whole) return `block ${t.block}`;
    return t.side ? `diff ${t.block} · ${t.side} ${rangeLabel(t)}` : `code ${t.block} · ${rangeLabel(t)}`;
  }
  if (side === "comment") return `${fromKind === "comment" ? "коментар" : "блок"} ${t.from}`;
  if (t.whole) return `блок ${t.block}`;
  return t.side ? `зміни ${t.block} · ${t.side} ${rangeLabel(t)}` : `код ${t.block} · ${rangeLabel(t)}`;
}

/** World rectangle to frame when navigating to an arrow end. */
export function endBounds(
  end: ArrowEnd,
  pos: Readonly<Record<string, Pos>>,
  metrics: Readonly<Record<string, BlockMeasure>>,
): Rect | null {
  if (end.kind === "block") {
    const p = pos[end.block];
    const m = metrics[end.block];
    if (!p || !m) return null;
    return { x0: p.x - 40, y0: p.y - 40, x1: p.x + m.w + 40, y1: p.y + m.h + 40 };
  }
  if (end.kind === "code") {
    const p = pos[end.block];
    const m = metrics[end.block];
    const A = end.side ? m?.sideLines?.[`${end.side}:${end.a}`] : m?.lines?.[end.a];
    const B = end.side ? m?.sideLines?.[`${end.side}:${end.b}`] : m?.lines?.[end.b];
    if (!p || !m || !A || !B) return null;
    return { x0: p.x, y0: p.y + A.top - 220, x1: p.x + m.w, y1: p.y + B.top + B.h + 220 };
  }
  const p = pos[end.from];
  const m = metrics[end.from];
  if (!p || !m) return null;
  return { x0: p.x - 40, y0: p.y - 40, x1: p.x + m.w + 40, y1: p.y + m.h + 40 };
}
