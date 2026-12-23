// Pure canvas geometry and viewport math: rectangles, overlap detection, fit-to-bounds, zoom, and
// screen-to-world coordinate transforms. No DOM, no storage, no globals; tested directly in Node.
import type { Pos } from "../../state/dist/commands.js";

export type { Pos };

export interface Size {
  w: number;
  h: number;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface View {
  x: number;
  y: number;
  s: number;
}

export const FREE_GAP = 40;
export const MIN_ZOOM = 0.04;
export const MAX_ZOOM = 4;
export const FIT_MAX_SCALE = 1.2;
export const VIEW_FOR_MAX_SCALE = 1.15;

export function rectOf(pos: Pos, size: Size): Rect {
  return { x0: pos.x, y0: pos.y, x1: pos.x + size.w, y1: pos.y + size.h };
}

export function union(a: Rect, b: Rect): Rect {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

/** Bounding box of a non-empty list of rectangles, or null when empty. */
export function boundsOf(rects: readonly Rect[]): Rect | null {
  const first = rects[0];
  if (!first) return null;
  let out = first;
  for (let i = 1; i < rects.length; i++) {
    const r = rects[i];
    if (r) out = union(out, r);
  }
  return out;
}

/** True when two rectangles overlap (strictly), expanded by an optional margin. */
export function meets(a: Rect, b: Rect, margin = 0): boolean {
  return a.x0 < b.x1 + margin && b.x0 < a.x1 + margin && a.y0 < b.y1 + margin && b.y0 < a.y1 + margin;
}

/** Every overlapping pair of ids (i < j) in the order given by `ids`. */
export function overlaps(ids: readonly string[], rects: Readonly<Record<string, Rect>>): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i < ids.length; i++) {
    const idA = ids[i];
    if (idA === undefined) continue;
    const a = rects[idA];
    if (!a) continue;
    for (let j = i + 1; j < ids.length; j++) {
      const idB = ids[j];
      if (idB === undefined) continue;
      const b = rects[idB];
      if (b && meets(a, b)) out.push([idA, idB]);
    }
  }
  return out;
}

/**
 * Compute a camera view that centres `bounds` inside `area` (viewport coordinates) at the largest
 * scale up to `maxScale` that fits both axes. Returns null if `bounds` or `area` is degenerate.
 */
export function fitToBounds(bounds: Rect, area: Rect, maxScale = FIT_MAX_SCALE): View | null {
  const bw = bounds.x1 - bounds.x0;
  const bh = bounds.y1 - bounds.y0;
  const aw = area.x1 - area.x0;
  const ah = area.y1 - area.y0;
  if (!(bw > 0 && bh > 0 && aw > 0 && ah > 0 && maxScale > 0)) return null;
  const s = Math.min(maxScale, aw / bw, ah / bh);
  return {
    s,
    x: (area.x0 + area.x1) / 2 - ((bounds.x0 + bounds.x1) / 2) * s,
    y: (area.y0 + area.y1) / 2 - ((bounds.y0 + bounds.y1) / 2) * s,
  };
}

/** Zoom around screen point `(cx, cy)` by `factor`, clamped to `[minScale, maxScale]`. */
export function zoomAt(
  view: View,
  cx: number,
  cy: number,
  factor: number,
  minScale = MIN_ZOOM,
  maxScale = MAX_ZOOM,
): View {
  const s = Math.min(maxScale, Math.max(minScale, view.s * factor));
  const k = s / view.s;
  return {
    s,
    x: cx - (cx - view.x) * k,
    y: cy - (cy - view.y) * k,
  };
}

/** Convert screen coordinates `(cx, cy)` to world coordinates under `view`. */
export function toWorld(view: View, cx: number, cy: number): Pos {
  return { x: (cx - view.x) / view.s, y: (cy - view.y) / view.s };
}

/** World coordinates of the centre of a viewport of size `viewport`. */
export function viewCentre(view: View, viewport: Size): Pos {
  return toWorld(view, viewport.w / 2, viewport.h / 2);
}

/** Euclidean distance from a point to a rectangle (0 when the point is inside or on an edge). */
export function pointToRectDistance(p: Pos, r: Rect): number {
  const dx = Math.max(r.x0 - p.x, 0, p.x - r.x1);
  const dy = Math.max(r.y0 - p.y, 0, p.y - r.y1);
  return Math.hypot(dx, dy);
}

/** Convert browser client coordinates to coordinates relative to a container's top-left corner. */
export function toLocalPoint(clientX: number, clientY: number, containerOrigin: Pos): Pos {
  return { x: clientX - containerOrigin.x, y: clientY - containerOrigin.y };
}

/** Position a popup near a local pointer point while keeping it clamped inside the container. */
export function clampPopupPos(
  localX: number,
  localY: number,
  popup: Size,
  container: Size,
  margin = 8,
  offset = 8,
): Pos {
  const maxX = Math.max(margin, container.w - popup.w - margin);
  const maxY = Math.max(margin, container.h - popup.h - margin);
  return {
    x: Math.max(margin, Math.min(localX + offset, maxX)),
    y: Math.max(margin, Math.min(localY + offset, maxY)),
  };
}
