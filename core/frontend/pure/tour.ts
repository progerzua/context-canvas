// Pure tour framing, chunking, part splitting, and deep-link hash helpers. No DOM, no globals.
// Allows verifying tours completely at the data level in Node without running browser tours.
import { VIEW_FOR_MAX_SCALE, fitToBounds, union } from "./geometry.js";
import type { BlockMeasure, Pos, Rect, TourStepData, View } from "./types.js";
import type { Side } from "../../state/dist/diff.js";
import { fromFocusEntry } from "../../state/dist/address.js";

export const READABLE = 0.85;

export interface StepFocusItem {
  id: string;
  side?: Side;
  a?: number;
  b?: number;
}

export interface StepPart {
  r: Rect;
  its: StepFocusItem[];
  chunk?: boolean;
}

export function stepItems(step: Pick<TourStepData, "focus">): StepFocusItem[] {
  return step.focus.map(f => {
    if (Array.isArray(f) && f.length === 4) {
      return { id: f[0], side: f[1], a: f[2], b: f[3] };
    }
    const r = fromFocusEntry(f);
    return r.kind === "whole" ? { id: r.block } : { id: r.block, a: r.a, b: r.b };
  });
}

export function itemRect(
  it: StepFocusItem,
  pos: Readonly<Record<string, Pos>>,
  metrics: Readonly<Record<string, BlockMeasure>>,
): Rect | null {
  const p = pos[it.id];
  const m = metrics[it.id];
  if (!p || !m) return null;
  if (it.a === undefined) return { x0: p.x, y0: p.y, x1: p.x + m.w, y1: p.y + m.h };
  const box = (n: number) => (it.side ? m.sideLines?.[`${it.side}:${n}`] : m.lines?.[n]);
  const A = box(it.a);
  const B = box(it.b ?? it.a);
  if (!A || !B) return { x0: p.x, y0: p.y, x1: p.x + m.w, y1: p.y + m.h };
  return { x0: p.x, y0: p.y + A.top - 64, x1: p.x + m.w, y1: p.y + B.top + B.h + 64 };
}

/**
 * Split a rectangle too tall to read at `readable` scale into overlapping screenfuls from top to bottom.
 */
export function chunksOf(r: Rect, area: Rect, readable = READABLE): Rect[] {
  const v = fitToBounds(r, area, VIEW_FOR_MAX_SCALE);
  if (v && v.s >= readable) return [r];
  const h = (area.y1 - area.y0) / readable - 30;
  if (!(h > 60)) return [r];
  const out: Rect[] = [];
  for (let y = r.y0; y < r.y1 - 1; y += h - 60) {
    out.push({ x0: r.x0, x1: r.x1, y0: y, y1: Math.min(r.y1, y + h) });
    if (y + h >= r.y1) break;
  }
  return out.length ? out : [r];
}

/**
 * Group consecutive focus items while their union stays readable (>= `readable` scale);
 * split far-apart items or very tall blocks into sequential parts.
 */
export function stepParts(
  step: Pick<TourStepData, "focus">,
  pos: Readonly<Record<string, Pos>>,
  metrics: Readonly<Record<string, BlockMeasure>>,
  area: Rect,
  readable = READABLE,
): StepPart[] {
  const parts: StepPart[] = [];
  for (const it of stepItems(step)) {
    const base = itemRect(it, pos, metrics);
    if (!base) continue;
    const rs = chunksOf(base, area, readable);
    if (rs.length > 1) {
      for (const r of rs) parts.push({ r, its: [it], chunk: true });
      continue;
    }
    const cur = parts[parts.length - 1];
    const r = rs[0]!;
    const merged = cur && !cur.chunk ? union(cur.r, r) : null;
    const mv = merged ? fitToBounds(merged, area, VIEW_FOR_MAX_SCALE) : null;
    if (cur && merged && mv && mv.s >= readable) {
      cur.r = merged;
      cur.its.push(it);
    } else {
      parts.push({ r, its: [it] });
    }
  }
  return parts;
}

export function stepView(
  step: Pick<TourStepData, "focus">,
  partIndex: number,
  pos: Readonly<Record<string, Pos>>,
  metrics: Readonly<Record<string, BlockMeasure>>,
  area: Rect,
  readable = READABLE,
): View | null {
  const ps = stepParts(step, pos, metrics, area, readable);
  if (!ps.length) return null;
  const idx = Math.max(0, Math.min(partIndex, ps.length - 1));
  return fitToBounds(ps[idx]!.r, area, VIEW_FOR_MAX_SCALE);
}

function parseParams(hashStr: string): [string, string][] {
  const raw = hashStr.startsWith("#") ? hashStr.slice(1) : hashStr;
  if (!raw) return [];
  const out: [string, string][] = [];
  for (const part of raw.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const k = eq < 0 ? part : part.slice(0, eq);
    const v = eq < 0 ? "" : part.slice(eq + 1);
    try {
      out.push([decodeURIComponent(k.replace(/\+/g, " ")), decodeURIComponent(v.replace(/\+/g, " "))]);
    } catch {
      out.push([k, v]);
    }
  }
  return out;
}

function serializeParams(entries: readonly [string, string][]): string {
  return entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
}

/** Parse `#tour=<id>&step=<1-based>` into `{ id, stepIndex }` (0-based), or null when no tour param. */
export function parseTourHash(hashStr: string): { id: string; stepIndex: number } | null {
  const map = new Map(parseParams(hashStr));
  const id = map.get("tour");
  if (!id) return null;
  const stepNum = +(map.get("step") || "1") || 1;
  return { id, stepIndex: Math.max(0, stepNum - 1) };
}

/** Update a hash string with the active tour and 1-based step (or remove them when exiting). */
export function formatTourHash(currentHash: string, tourId: string | null, stepIndex = 0): string {
  const entries = parseParams(currentHash).filter(([k]) => k !== "focus" && k !== "tour" && k !== "step");
  if (tourId) {
    entries.push(["tour", tourId], ["step", String(stepIndex + 1)]);
  }
  return "#" + serializeParams(entries);
}

export function tourNextLabel(
  part: number,
  nParts: number,
  isLastStep: boolean,
  nextTourTitle: string | null,
  english = false,
): string {
  if (english) {
    if (part < nParts - 1) return `Next · part ${part + 2} ›`;
    if (!isLastStep) return "Next ›";
    return nextTourTitle ? `Next tour · ${nextTourTitle} ›` : "Finish ✓";
  }
  if (part < nParts - 1) return `Далі: частина ${part + 2} ›`;
  if (!isLastStep) return "Далі ›";
  if (nextTourTitle) return `Далі: тур «${nextTourTitle}» ›`;
  return "Завершити ✓";
}
