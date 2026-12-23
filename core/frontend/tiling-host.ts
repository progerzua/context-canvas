// Pane host for one tiling tree. Leaf views are mounted by the caller (mountCanvas);
// this module only owns the tree, the dividers, and which live instance sits in which pane.
// A pane element is created once per paneId and moved when the tree changes. Closing it
// disposes that canvas; neighbours stay mounted.
import type { CanvasInstance } from "./canvas.js";
import {
  MIN_PANE_PX,
  clearMaximized,
  closePane,
  collectionChangeKind,
  focusPane,
  leavesOf,
  maximizePane,
  measureLayout,
  ratioAt,
  resizeSplit,
  setPaneKind,
  setPaneView,
  splitPane,
  type PaneKind,
  type Tiling,
  type TilingResult,
  type ViewBinding,
} from "./pure/tiling.js";

export const TILE_GAP = 6;

export interface CanvasChoice {
  canvasId: string;
  title: string;
  /** Project that owns the canvas. Falls back to the leaf's project when omitted. */
  projectId?: string;
}

export interface TilingHostOptions {
  /**
   * Mount one view into a fresh element. Called again only if that pane's view changes.
   * A later non-canvas View implements this same function; the host does not know Canvas.
   */
  mount: (paneId: string, element: HTMLElement, view: ViewBinding) => CanvasInstance;
  /** Canvases the pane chrome can switch to. Omitted when the page has only one canvas. */
  choices?: readonly CanvasChoice[];
  gap?: number;
  minPane?: number;
  onChange?: (tiling: Tiling) => void;
  /** Called before a pane's canvas is disposed, so the page can drop its handle. */
  onUnmount?: (paneId: string) => void;
  /**
   * The kind this pane is leaving. The page pushes it onto Back.
   * `next` is set when the collection changes, so the entry is stored where the pane will look.
   */
  onBeforeKind?: (paneId: string, kind: PaneKind, next?: ViewBinding) => void;
}

export interface TilingHost {
  readonly root: HTMLElement;
  getTiling(): Tiling;
  split(paneId: string, direction: "row" | "column"): TilingResult;
  setView(paneId: string, view: ViewBinding): TilingResult;
  setKind(paneId: string, kind: PaneKind): TilingResult;
  close(paneId: string): TilingResult;
  focus(paneId: string): TilingResult;
  maximize(paneId: string): TilingResult;
  restore(): TilingResult;
  layout(): void;
  dispose(): void;
}

interface LivePane {
  element: HTMLElement;
  canvasEl: HTMLElement;
  canvas: CanvasInstance;
  viewKey: string;
}

const TEXT_SEL = "input, textarea, select, [contenteditable='true']";

function viewKey(view: ViewBinding): string {
  return `${view.projectId}\u0000${view.canvasId}\u0000${view.kind ?? "spatial"}`;
}

function pathKey(path: readonly number[]): string {
  return path.join(".");
}

function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

function vacantCanvas(paneId: string, root: HTMLElement): CanvasInstance {
  return {
    paneId,
    root,
    ready: Promise.resolve(),
    focus: () => false,
    fit: () => {},
    goBack: () => {},
    resize: () => {},
    getView: () => ({ x: 0, y: 0, s: 1 }),
    getSnapshot: () => null,
    setTheme: () => {},
    dispose: () => {},
  };
}

export function mountTilingHost(root: HTMLElement, initial: Tiling, options: TilingHostOptions): TilingHost {
  const gap = options.gap ?? TILE_GAP;
  const minPane = options.minPane ?? MIN_PANE_PX;
  const ac = new AbortController();
  const { signal } = ac;
  let tiling = initial;
  let disposed = false;
  let maximizedHold: string | null = null;
  let heldScroll: { x: number; y: number } | null = null;
  const panes = new Map<string, LivePane>();
  const dividers = new Map<string, HTMLElement>();

  root.classList.add("tile-host");
  const stage = document.createElement("div");
  stage.className = "tile-stage";
  root.replaceChildren(stage);

  const freshPaneId = (): string => {
    const taken = new Set(leavesOf(tiling).map((leaf) => leaf.paneId));
    let n = taken.size + 1;
    let id = `pane-${n}`;
    while (taken.has(id)) {
      n += 1;
      id = `pane-${n}`;
    }
    return id;
  };

  const commit = (result: TilingResult): TilingResult => {
    if (!result.ok || disposed) return result;
    tiling = result.tiling;
    layout();
    options.onChange?.(tiling);
    return result;
  };

  const focusCanvas = (paneId: string, keepTyping: boolean): void => {
    if (keepTyping) return;
    const live = panes.get(paneId);
    if (!live) return;
    const viewport = live.canvasEl.querySelector<HTMLElement>("[data-role='viewport']");
    const target = viewport ?? live.canvasEl;
    if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
    try {
      target.focus({ preventScroll: true });
    } catch {
      /* the element may not be focusable yet */
    }
  };

  stage.addEventListener(
    "focusin",
    (event) => {
      if (disposed) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const paneId = target.closest<HTMLElement>("[data-pane-id]")?.dataset.paneId;
      if (!paneId || paneId === tiling.focusedPaneId) return;
      if (tiling.maximizedPaneId && tiling.maximizedPaneId !== paneId) reveal();
      const result = focusPane(tiling, paneId);
      if (!result.ok) return;
      tiling = result.tiling;
      layout();
      options.onChange?.(tiling);
    },
    { signal },
  );

  stage.addEventListener(
    "pointerdown",
    (event) => {
      if (disposed) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".tile-gap")) return;
      const pane = target.closest<HTMLElement>("[data-pane-id]");
      const paneId = pane?.dataset.paneId;
      if (!paneId || paneId === tiling.focusedPaneId) return;
      const typing = target.closest(TEXT_SEL) !== null;
      const result = focusPane(tiling, paneId);
      if (!result.ok) return;
      commit(result);
      focusCanvas(paneId, typing);
    },
    { signal },
  );

  stage.addEventListener(
    "change",
    (event) => {
      if (disposed) return;
      const sel = event.target;
      if (!(sel instanceof HTMLSelectElement)) return;
      const paneId = sel.closest<HTMLElement>("[data-pane-id]")?.dataset.paneId;
      const leaf = paneId ? leavesOf(tiling).find((item) => item.paneId === paneId) : undefined;
      if (sel.matches("[data-tile-view]")) {
        const next = sel.value;
        if (!paneId || !leaf || (next !== "spatial" && next !== "sequential" && next !== "block")) return;
        const from = leaf.view.kind ?? "spatial";
        if (from === next) return;
        options.onBeforeKind?.(paneId, from);
        commit(setPaneKind(tiling, paneId, next));
        return;
      }
      if (!sel.matches("[data-tile-canvas]")) return;
      const choice = (options.choices ?? []).find((item) => item.canvasId === sel.value);
      const projectId = choice?.projectId ?? leaf?.view.projectId;
      if (!paneId || !leaf || !projectId || (sel.value === leaf.view.canvasId && projectId === leaf.view.projectId)) return;
      const from = leaf.view.kind ?? "spatial";
      // A Block address belongs to one collection. Another collection cannot show it, so the
      // pane becomes Sequential and the Block place is pushed onto Back first.
      const nextView: ViewBinding = { projectId, canvasId: sel.value, kind: collectionChangeKind(from) };
      if (from === "block") options.onBeforeKind?.(paneId, from, nextView);
      setView(paneId, nextView);
    },
    { signal },
  );

  stage.addEventListener(
    "click",
    (event) => {
      if (disposed) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const menuBtn = target.closest<HTMLElement>("[data-tile-menu]");
      if (menuBtn && stage.contains(menuBtn)) {
        const pane = menuBtn.closest<HTMLElement>(".tile-pane");
        if (!pane) return;
        const open = pane.classList.toggle("tile-menu-open");
        menuBtn.setAttribute("aria-expanded", String(open));
        for (const other of stage.querySelectorAll<HTMLElement>(".tile-pane.tile-menu-open")) {
          if (other !== pane) other.classList.remove("tile-menu-open");
        }
        return;
      }
      const button = target.closest<HTMLElement>("[data-tile-action]");
      if (!button || !stage.contains(button)) {
        for (const open of stage.querySelectorAll<HTMLElement>(".tile-menu-open")) open.classList.remove("tile-menu-open");
        return;
      }
      button.closest<HTMLElement>(".tile-pane")?.classList.remove("tile-menu-open");
      const paneId = button.closest<HTMLElement>("[data-pane-id]")?.dataset.paneId;
      const action = button.dataset.tileAction;
      if (!paneId || !action) return;
      if (action === "row" || action === "column") split(paneId, action);
      else if (action === "close") close(paneId);
      else if (action === "maximize") {
        if (tiling.maximizedPaneId === paneId) restore();
        else maximize(paneId);
      }
    },
    { signal },
  );

  stage.addEventListener(
    "pointerdown",
    (event) => {
      if (disposed || event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.classList.contains("tile-gap")) return;
      const path = (target.dataset.path ?? "").split(".").filter(Boolean).map((part) => Number(part));
      const direction = target.dataset.direction === "column" ? "column" : "row";
      const origin = Number(target.dataset.origin ?? "0");
      const span = Number(target.dataset.span ?? "0");
      if (!Number.isFinite(origin) || !Number.isFinite(span) || span <= gap) return;
      target.classList.add("tile-dragging");
      target.setPointerCapture(event.pointerId);
      const move = (ev: PointerEvent): void => {
        if (disposed) return;
        const stageRect = stage.getBoundingClientRect();
        const along = direction === "row"
          ? ev.clientX - stageRect.left + stage.scrollLeft
          : ev.clientY - stageRect.top + stage.scrollTop;
        const ratio = ratioAt(along - origin, span, gap);
        const width = root.clientWidth;
        const height = root.clientHeight;
        if (width <= 0 || height <= 0) return;
        const resized = resizeSplit(tiling, path, ratio, { width, height, gap, minPane });
        if (resized.ok) {
          tiling = resized.tiling;
          layout();
          options.onChange?.(tiling);
        }
      };
      const up = (): void => {
        target.classList.remove("tile-dragging");
        target.removeEventListener("pointermove", move);
        target.removeEventListener("pointerup", up);
        target.removeEventListener("pointercancel", up);
      };
      target.addEventListener("pointermove", move);
      target.addEventListener("pointerup", up);
      target.addEventListener("pointercancel", up);
    },
    { signal },
  );

  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(() => {
      if (!disposed) layout();
    });
    observer.observe(root);
    signal.addEventListener("abort", () => observer.disconnect());
  }

  function placePane(live: LivePane, frame: { x: number; y: number; w: number; h: number }, covered: boolean): void {
    const { element } = live;
    element.classList.toggle("tile-active", element.dataset.paneId === tiling.focusedPaneId);
    element.classList.toggle("tile-covered", covered);
    element.classList.toggle("tile-narrow", frame.w < 480);
    element.style.left = `${frame.x}px`;
    element.style.top = `${frame.y}px`;
    element.style.width = `${frame.w}px`;
    element.style.height = `${frame.h}px`;
    const maxButton = element.querySelector<HTMLButtonElement>("[data-tile-action='maximize']");
    if (maxButton) maxButton.textContent = tiling.maximizedPaneId === element.dataset.paneId ? "Повернути" : "Розгорнути";
    const sel = element.querySelector<HTMLSelectElement>("[data-tile-canvas]");
    const leaf = leavesOf(tiling).find((item) => item.paneId === element.dataset.paneId);
    if (sel && leaf && sel.value !== leaf.view.canvasId) sel.value = leaf.view.canvasId;
    const viewSel = element.querySelector<HTMLSelectElement>("[data-tile-view]");
    const kind = leaf?.view.kind ?? "spatial";
    if (viewSel && viewSel.value !== kind) viewSel.value = kind;
  }

  function ensurePane(paneId: string, view: ViewBinding, missing: boolean): LivePane {
    const key = `${missing ? "missing" : "live"}\u0000${viewKey(view)}`;
    const existing = panes.get(paneId);
    if (existing && existing.viewKey === key) {
      if (existing.element.parentElement !== stage) stage.append(existing.element);
      return existing;
    }
    if (existing) {
      options.onUnmount?.(paneId);
      existing.canvas.dispose();
      existing.element.remove();
    }
    const element = document.createElement("section");
    element.className = "tile-pane";
    element.dataset.paneId = paneId;
    const choices = options.choices ?? [];
    const select = choices.length
      ? `<select data-tile-canvas aria-label="Канвас панелі">${choices.map((choice) => `<option value="${esc(choice.canvasId)}">${esc(choice.title)}</option>`).join("")}</select>`
      : "";
    const viewSelect = `<select data-tile-view aria-label="Подання"><option value="spatial">Карта</option><option value="sequential">Послідовне</option><option value="block">Блок</option></select>`;
    element.innerHTML =
      `<div class="tile-chrome">` +
      `<button type="button" class="tile-menu-btn" data-tile-menu aria-expanded="false" aria-label="Дії панелі">Дії</button>` +
      `<div class="tile-actions">${select}${viewSelect}` +
      `<button type="button" data-tile-action="row">Поруч</button>` +
      `<button type="button" data-tile-action="column">Нижче</button>` +
      `<button type="button" data-tile-action="maximize">Розгорнути</button>` +
      `<button type="button" data-tile-action="close">Закрити</button></div></div>` +
      `<div class="tile-canvas"></div>`;
    const canvasEl = element.querySelector(".tile-canvas");
    if (!(canvasEl instanceof HTMLElement)) throw new Error("tile canvas slot missing");
    stage.append(element);
    const canvas = missing ? vacantCanvas(paneId, canvasEl) : options.mount(paneId, canvasEl, view);
    if (missing) {
      canvasEl.tabIndex = -1;
      canvasEl.innerHTML = `<p class="tile-missing" role="status">Canvas недоступний</p>`;
    }
    const live = { element, canvasEl, canvas, viewKey: key };
    panes.set(paneId, live);
    return live;
  }

  function layout(): void {
    if (disposed) return;
    const width = root.clientWidth;
    const height = root.clientHeight;
    if (width <= 0 || height <= 0) return;
    const measured = measureLayout(tiling, width, height, gap, minPane);
    const maximized = tiling.maximizedPaneId;
    root.classList.toggle("tile-maximized", Boolean(maximized));
    let restoreScroll: { x: number; y: number } | null = null;
    if (maximized) {
      if (!maximizedHold) heldScroll = { x: root.scrollLeft, y: root.scrollTop };
      maximizedHold = maximized;
    } else if (maximizedHold) {
      restoreScroll = heldScroll;
      heldScroll = null;
      maximizedHold = null;
    }
    let extentW = width;
    let extentH = height;
    if (!maximized) {
      for (const frame of measured.panes) {
        extentW = Math.max(extentW, frame.x + frame.w);
        extentH = Math.max(extentH, frame.y + frame.h);
      }
    }
    stage.style.width = `${extentW}px`;
    stage.style.height = `${extentH}px`;
    const alive = new Set(measured.panes.map((frame) => frame.paneId));
    for (const [paneId, live] of panes) {
      if (alive.has(paneId)) continue;
      options.onUnmount?.(paneId);
      live.canvas.dispose();
      live.element.remove();
      panes.delete(paneId);
    }
    for (const frame of measured.panes) {
      const leaf = leavesOf(tiling).find((item) => item.paneId === frame.paneId);
      if (!leaf) continue;
      const live = ensurePane(frame.paneId, leaf.view, leaf.missing === true);
      if (maximized && maximized === frame.paneId) {
        placePane(live, { x: 0, y: 0, w: width, h: height }, false);
      } else {
        placePane(live, frame, maximized !== null);
      }
      live.canvas.resize();
    }
    const seen = new Set<string>();
    for (const divider of maximized ? [] : measured.dividers) {
      const key = `${pathKey(divider.path)}:${divider.direction}`;
      seen.add(key);
      let el = dividers.get(key);
      if (!el) {
        el = document.createElement("div");
        el.className = "tile-gap";
        el.setAttribute("role", "separator");
        stage.append(el);
        dividers.set(key, el);
      }
      el.dataset.path = pathKey(divider.path);
      el.dataset.direction = divider.direction;
      el.dataset.origin = String(divider.origin);
      el.dataset.span = String(divider.span);
      el.setAttribute("aria-orientation", divider.direction === "row" ? "vertical" : "horizontal");
      el.style.left = `${divider.x}px`;
      el.style.top = `${divider.y}px`;
      el.style.width = `${divider.w}px`;
      el.style.height = `${divider.h}px`;
    }
    for (const [key, el] of dividers) {
      if (seen.has(key)) continue;
      el.remove();
      dividers.delete(key);
    }
    if (maximized) {
      root.scrollLeft = 0;
      root.scrollTop = 0;
    } else if (restoreScroll) {
      root.scrollLeft = restoreScroll.x;
      root.scrollTop = restoreScroll.y;
    }
  }

  function reveal(): void {
    if (disposed || !tiling.maximizedPaneId) return;
    const cleared = clearMaximized(tiling);
    if (!cleared.ok) return;
    tiling = cleared.tiling;
    layout();
    options.onChange?.(tiling);
  }

  function split(paneId: string, direction: "row" | "column"): TilingResult {
    reveal();
    const result = commit(splitPane(tiling, paneId, direction, freshPaneId()));
    if (result.ok) focusCanvas(result.tiling.focusedPaneId, false);
    return result;
  }

  function setView(paneId: string, view: ViewBinding): TilingResult {
    reveal();
    const result = commit(setPaneView(tiling, paneId, view));
    if (result.ok) focusCanvas(paneId, false);
    return result;
  }

  function setKind(paneId: string, kind: PaneKind): TilingResult {
    return commit(setPaneKind(tiling, paneId, kind));
  }

  function close(paneId: string): TilingResult {
    if (tiling.maximizedPaneId && tiling.maximizedPaneId !== paneId) reveal();
    const result = commit(closePane(tiling, paneId));
    if (result.ok) focusCanvas(result.tiling.focusedPaneId, false);
    return result;
  }

  function focus(paneId: string): TilingResult {
    if (tiling.maximizedPaneId && tiling.maximizedPaneId !== paneId) reveal();
    const result = commit(focusPane(tiling, paneId));
    if (result.ok) focusCanvas(paneId, false);
    return result;
  }

  function maximize(paneId: string): TilingResult {
    return commit(maximizePane(tiling, paneId));
  }

  function restore(): TilingResult {
    const result = commit(clearMaximized(tiling));
    if (result.ok) focusCanvas(result.tiling.focusedPaneId, false);
    return result;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    ac.abort();
    for (const [paneId, live] of panes) {
      options.onUnmount?.(paneId);
      live.canvas.dispose();
      live.element.remove();
    }
    panes.clear();
    for (const el of dividers.values()) el.remove();
    dividers.clear();
    root.classList.remove("tile-host");
  }

  layout();
  focusCanvas(tiling.focusedPaneId, false);

  return { root, getTiling: () => tiling, split, setView, setKind, close, focus, maximize, restore, layout, dispose };
}
