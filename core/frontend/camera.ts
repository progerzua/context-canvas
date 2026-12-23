// Camera & interruptible view animation controller.
// Owns pane-local camera state (view, touched, trail), container-relative coordinate transforms,
// and local view persistence (debounced + pagehide + dispose flush).
import {
  VIEW_FOR_MAX_SCALE,
  boundsOf,
  fitToBounds,
  toLocalPoint,
  toWorld as pureToWorld,
  viewCentre as pureViewCentre,
  zoomAt as pureZoomAt,
} from "./pure/geometry.js";
import type { Pos, Rect, View } from "./pure/types.js";

export interface CameraOptions {
  root: HTMLElement;
  viewport: HTMLElement;
  world: HTMLElement;
  zoomLabel: HTMLElement;
  toolbar: HTMLElement;
  tourEl: HTMLElement;
  backBtn: HTMLElement;
  getRect: (id: string) => Rect | null;
  getAllIds: () => string[];
  loadView: () => View | null;
  saveView: (v: View) => void;
}

export interface CameraController {
  readonly view: View;
  readonly trail: View[];
  isTouched(): boolean;
  markTouched(): void;
  area(): Rect;
  applyView(): void;
  zoomAt(clientX: number, clientY: number, factor: number): void;
  panBy(dx: number, dy: number): void;
  fit(ids?: readonly string[]): void;
  viewFor(r: Rect): View;
  toWorld(clientX: number, clientY: number): Pos;
  viewCentre(): Pos;
  stopAnim(): void;
  animateTo(target: View, dur?: number): void;
  goTo(target: View, onLand?: () => void, remember?: boolean): void;
  goBack(): void;
  restoreSavedView(): boolean;
  dispose(): void;
}

export function createCamera(opts: CameraOptions): CameraController {
  const { root, viewport, world, zoomLabel, toolbar, tourEl, backBtn, getRect, getAllIds, loadView, saveView } = opts;
  const view: View = { x: 0, y: 0, s: 1 };
  const trail: View[] = [];
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const ac = new AbortController();
  const { signal } = ac;

  let touched = false;
  let disposed = false;
  let viewSaveTimer = 0;
  let anim = 0;
  let animTimer = 0;
  let landTimer = 0;

  const vpLocal = (clientX: number, clientY: number): Pos => {
    const r = viewport.getBoundingClientRect();
    return toLocalPoint(clientX, clientY, { x: r.left, y: r.top });
  };

  const flushSave = (): void => {
    if (!viewSaveTimer) return;
    clearTimeout(viewSaveTimer);
    viewSaveTimer = 0;
    if (view.s > 0 && Number.isFinite(view.x) && Number.isFinite(view.y)) {
      saveView({ x: view.x, y: view.y, s: view.s });
    }
  };

  const scheduleSave = (): void => {
    if (disposed) return;
    if (!(view.s > 0) || !Number.isFinite(view.x) || !Number.isFinite(view.y)) return;
    clearTimeout(viewSaveTimer);
    viewSaveTimer = window.setTimeout(() => {
      viewSaveTimer = 0;
      if (!disposed) saveView({ x: view.x, y: view.y, s: view.s });
    }, 120);
  };

  // A switch to another canvas unloads this page; flush any pending view write immediately.
  window.addEventListener("pagehide", flushSave, { signal });

  const applyView = (): void => {
    if (disposed) return;
    scheduleSave();
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.s})`;
    world.style.setProperty("--inv", String(1 / view.s));
    root.classList.toggle("far", view.s < 0.4);
    viewport.style.backgroundSize = `${22 * view.s}px ${22 * view.s}px`;
    viewport.style.backgroundPosition = `${view.x}px ${view.y}px`;
    zoomLabel.textContent = Math.round(view.s * 100) + "%";
  };

  const area = (): Rect => {
    const vpRect = viewport.getBoundingClientRect();
    const tbRect = toolbar.getBoundingClientRect();
    const top = Math.max(0, tbRect.bottom - vpRect.top) + 18;
    const bottom =
      (root.classList.contains("touring") ? tourEl.getBoundingClientRect().top - vpRect.top : vpRect.height) - 18;
    return { x0: 20, y0: top, x1: vpRect.width - 20, y1: bottom };
  };

  const viewFor = (r: Rect): View => fitToBounds(r, area(), VIEW_FOR_MAX_SCALE) || { ...view };

  const zoomAt = (clientX: number, clientY: number, factor: number): void => {
    const p = vpLocal(clientX, clientY);
    Object.assign(view, pureZoomAt(view, p.x, p.y, factor));
    applyView();
  };

  const panBy = (dx: number, dy: number): void => {
    view.x += dx;
    view.y += dy;
    applyView();
  };

  const fit = (ids?: readonly string[]): void => {
    if (disposed) return;
    const list = (ids && ids.length ? ids : getAllIds()).map(getRect).filter((r): r is Rect => r !== null);
    const bounds = boundsOf(list);
    if (!bounds) return;
    const vpRect = viewport.getBoundingClientRect();
    const embedded = root.closest(".tile-host") !== null;
    const pad = embedded ? 10 : 28;
    const top = toolbar.offsetHeight + (embedded ? 8 : 56);
    const v = fitToBounds(bounds, { x0: pad, y0: top, x1: vpRect.width - pad, y1: vpRect.height - pad });
    if (!v) return;
    Object.assign(view, v);
    applyView();
  };

  const toWorld = (clientX: number, clientY: number): Pos => {
    const p = vpLocal(clientX, clientY);
    return pureToWorld(view, p.x, p.y);
  };

  const viewCentre = (): Pos => {
    const r = viewport.getBoundingClientRect();
    return pureViewCentre(view, { w: r.width, h: r.height });
  };

  const clearAnimHandles = (): void => {
    if (anim) cancelAnimationFrame(anim);
    anim = 0;
    clearTimeout(animTimer);
    animTimer = 0;
  };

  const stopAnim = (): void => {
    clearAnimHandles();
    clearTimeout(landTimer);
    landTimer = 0;
  };

  // Glide to a view: zoom on a log scale while the centre moves. Reduced motion jumps; timer finishes if hidden.
  const animateTo = (target: View, dur = 700): void => {
    if (disposed) return;
    stopAnim();
    const jump = (): void => {
      // Normal completion: clear RAF/fallback handles without cancelling an already-scheduled goTo onLand flash.
      clearAnimHandles();
      if (disposed) return;
      Object.assign(view, target);
      applyView();
    };
    if (reduceMotion.matches) {
      jump();
      return;
    }
    const from = { ...view };
    const A = area();
    const cx = (A.x0 + A.x1) / 2;
    const cy = (A.y0 + A.y1) / 2;
    const c0 = { x: (cx - from.x) / from.s, y: (cy - from.y) / from.s };
    const c1 = { x: (cx - target.x) / target.s, y: (cy - target.y) / target.s };
    const t0 = performance.now();
    const ease = (u: number): number => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
    const tick = (now: number): void => {
      if (disposed) return;
      const u = Math.min(1, Math.max(0, (now - t0) / dur));
      const e = ease(u);
      const s = from.s * Math.pow(target.s / from.s, e);
      view.s = s;
      view.x = cx - (c0.x + (c1.x - c0.x) * e) * s;
      view.y = cy - (c0.y + (c1.y - c0.y) * e) * s;
      applyView();
      if (u < 1) anim = requestAnimationFrame(tick);
      else jump();
    };
    anim = requestAnimationFrame(tick);
    animTimer = window.setTimeout(jump, dur + 150);
  };

  const goTo = (target: View, onLand?: () => void, remember = true): void => {
    if (disposed) return;
    if (remember) {
      trail.push({ ...view });
      if (trail.length > 30) trail.shift();
      backBtn.hidden = false;
    }
    animateTo(target, 650);
    if (onLand) {
      landTimer = window.setTimeout(() => {
        landTimer = 0;
        if (!disposed) onLand();
      }, reduceMotion.matches ? 0 : 600);
    }
  };

  const goBack = (): void => {
    if (disposed) return;
    const v = trail.pop();
    backBtn.hidden = trail.length === 0;
    if (v) animateTo(v, 550);
  };

  const restoreSavedView = (): boolean => {
    if (disposed) return false;
    const saved = loadView();
    if (saved && saved.s > 0 && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      Object.assign(view, saved);
      applyView();
      return true;
    }
    return false;
  };

  backBtn.addEventListener(
    "click",
    e => {
      (e.currentTarget as HTMLElement).blur();
      root.focus({ preventScroll: true });
      goBack();
    },
    { signal },
  );

  const dispose = (): void => {
    if (disposed) return;
    flushSave();
    disposed = true;
    stopAnim();
    clearTimeout(viewSaveTimer);
    viewSaveTimer = 0;
    ac.abort();
  };

  return {
    view,
    trail,
    isTouched: () => touched,
    markTouched: () => {
      touched = true;
    },
    area,
    applyView,
    zoomAt,
    panBy,
    fit,
    viewFor,
    toWorld,
    viewCentre,
    stopAnim,
    animateTo,
    goTo,
    goBack,
    restoreSavedView,
    dispose,
  };
}
