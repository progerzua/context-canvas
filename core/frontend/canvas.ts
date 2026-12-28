import { parseTourHash } from "./pure/tour.js";
// Reusable Canvas view instance: mountCanvas(root, inputs) -> CanvasInstance.
// Zero document.getElementById, zero document.querySelectorAll, zero document.body mutations:
// every DOM node, CSS class, pointer coordinate, popup clamp, hotkey, SVG ID, ResizeObserver,
// animation, and store subscription is strictly scoped to `root` and released by `dispose()`.
import { english } from "./static-ui.js";
import type { CanvasSnapshot, Pos } from "../state/dist/commands.js";
import { createArrowMenu } from "./arrows.js";
import {
  createProjectBridge,
  dropKey,
  loadJson,
  saveJson,
  type LegacyImportKeys,
  type ProjectBridge,
  type SplitBridge,
} from "./bridge.js";
import { createCamera } from "./camera.js";
import { createGestures } from "./gestures.js";
import type { Side } from "../state/dist/address.js";
import { createMeasurer, relTop } from "./measure.js";
import { buildRowIndex, lineRows, linesIn } from "./line-locator.js";
import {
  meets,
  overlaps as pureOverlaps,
  pointToRectDistance,
  rectOf as pureRectOf,
  type Rect,
  type View,
} from "./pure/geometry.js";
import { escHtml } from "./pure/highlight.js";
import { targetsOf } from "./pure/targets.js";
import type { StorageKeys } from "./pure/keys.js";
import { autoLayout as pureAutoLayout, copyPositions, placeFresh as purePlaceFresh } from "./pure/layout.js";
import type { CanvasStatePort } from "./pure/store.js";
import {
  stepItems,
  stepParts as pureStepParts,
  stepView as pureStepView,
  tourNextLabel,
} from "./pure/tour.js";
import type {
  ArrowEnd,
  BlockData,
  BlockMeasure,
  PageData,
  PinData,
  TargetRef,
  TourData,
  TourStepData,
} from "./pure/types.js";
import { buildWiresSvg, targetY as pureTargetY } from "./pure/wires.js";
import {
  applyBlockPositions,
  cleanupCanvasDom,
  createOverlapsWidget,
  ensureCanvasDom,
  initToolbar,
  mountBlocks,
  refreshMarks as domRefreshMarks,
  renderBlockPanel as domRenderBlockPanel,
  renderPinsDom,
  showNotice,
} from "./render-dom.js";

export type FocusTarget =
  | string
  | { block: string; side?: Side; lines?: readonly [number, number] }
  | ArrowEnd;

export interface FocusOptions {
  instant?: boolean;
  remember?: boolean;
  flash?: boolean;
}

export interface ViewStorage {
  load(): View | null;
  save(view: View): void;
}

export interface StandaloneCanvasOptions {
  keys: StorageKeys;
  inWorkspace?: boolean;
  splitBridge?: SplitBridge;
  followTourHash?: boolean;
  keepCentreOnResize?: boolean;
  initialTour?: { id: string; stepIndex: number } | null;
  onTourHashChange?: (tourId: string | null, stepIndex: number) => void;
  updateDocumentTitle?: boolean;
  hideStartHint?: boolean;
  holdInitialView?: () => boolean;
}

/** Internal handle exposed exclusively to legacy-boot.ts for backward-compatible CDP window.* facade. */
export interface LegacyFacadeHandles {
  blocks: readonly BlockData[];
  byId: Record<string, BlockData>;
  els: Record<string, HTMLElement>;
  placed: Set<string>;
  live: (id: string) => boolean;
  targets: TargetRef[];
  pos: Record<string, Pos>;
  W: (id: string) => number;
  H: (id: string) => number;
  rectOf: (id: string) => Rect;
  overlaps: () => [string, string][];
  lineBox: (id: string, line: number) => { top: number; h: number };
  targetY: (t: TargetRef) => number;
  ovBtn: HTMLButtonElement;
  vp: HTMLElement;
  view: View;
  trail: View[];
  applyView: () => void;
  applyPositions: () => void;
  savePositions: () => void;
  updateOverlaps: () => void;
  stopTourAnim: () => void;
  pinText: (p: PinData) => string;
  addPin: (p: Pos) => void;
  menuOpen: () => boolean;
  goBack: () => void;
  otherPane: () => ((end: ArrowEnd) => void) | null;
  toggleSplit: () => void;
  renderBlockPanel: () => void;
  projectBridge: ProjectBridge | null;
  getAuto: () => Record<string, Pos> | null;
  getMode: () => string;
  getDrag: () => unknown;
  getPins: () => readonly PinData[];
  getFit: () => (ids?: readonly string[]) => void;
  setFit: (fn: (ids?: readonly string[]) => void) => void;
}

export interface CanvasMountInputs {
  data: PageData;
  paneId?: string;
  port?: CanvasStatePort;
  ownsPort?: boolean;
  viewStorage?: ViewStorage;
  initialView?: View;
  initialFocus?: readonly string[];
  theme?: "light" | "dark";
  compact?: boolean;
  onNavigateOtherPane?: (end: ArrowEnd) => void;
  legacyImportKeys?: LegacyImportKeys;
  standalone?: StandaloneCanvasOptions;
  /** Explicit pane-local block-drag lock (Static Canvas outside Workspace). Never inferred from `port`. */
  blockDragLock?: boolean;
  /** Internal compatibility flag for single-page template.html bootstrap only. */
  legacyDom?: boolean;
  /** Internal hook for legacy-boot.ts to attach the window.* CDP compatibility facade. */
  onLegacyHandles?: (handles: LegacyFacadeHandles) => void;
}

export interface CanvasInstance {
  readonly paneId: string;
  readonly root: HTMLElement;
  readonly ready: Promise<void>;
  focus(target: FocusTarget, opts?: FocusOptions): boolean;
  fit(ids?: readonly string[]): void;
  goBack(): void;
  resize(): void;
  getView(): View;
  getSnapshot(): CanvasSnapshot | null;
  setTheme(theme: "light" | "dark" | null): void;
  dispose(): void;
}

let nextPaneSeq = 0;

function defaultPaneId(): string {
  return `pane-${++nextPaneSeq}`;
}

function isArrowEnd(t: FocusTarget): t is ArrowEnd {
  return typeof t === "object" && t !== null && "kind" in t;
}

export function mountCanvas(root: HTMLElement, inputs: CanvasMountInputs): CanvasInstance {
  const { data: DATA, port, ownsPort = false, viewStorage, initialView, initialFocus, onNavigateOtherPane, legacyImportKeys, standalone } = inputs;
  const paneId = inputs.paneId || defaultPaneId();
  const legacyDom = Boolean(inputs.legacyDom);
  const ac = new AbortController();
  const { signal } = ac;
  let disposed = false;

  const dom = ensureCanvasDom(root, paneId, legacyDom);

  // Per-pane theme & author CSS variables (so embedded panes work with independent light/dark themes
  // even without a global <style id="authors"> in <head>).
  const darkMedia = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  let paneTheme: "light" | "dark" | null = inputs.theme ?? null;

  const isDarkEffective = (): boolean => {
    if (paneTheme === "dark") return true;
    if (paneTheme === "light") return false;
    const docTheme = document.documentElement.dataset.theme;
    if (docTheme === "dark") return true;
    if (docTheme === "light") return false;
    return Boolean(darkMedia?.matches);
  };

  const applyAuthorColors = (): void => {
    const dark = isDarkEffective();
    for (const a of DATA.authors) {
      root.style.setProperty(`--au-${a.key}`, dark ? a.dark : a.light);
    }
  };

  const setTheme = (theme: "light" | "dark" | null): void => {
    if (disposed) return;
    paneTheme = theme;
    if (legacyDom) {
      if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
      else delete document.documentElement.dataset.theme;
    } else {
      if (theme === "dark" || theme === "light") root.dataset.theme = theme;
      else delete root.dataset.theme;
    }
    applyAuthorColors();
  };
  if (inputs.theme) setTheme(inputs.theme);
  else applyAuthorColors();
  darkMedia?.addEventListener("change", applyAuthorColors, { signal });

  initToolbar(dom, DATA, Boolean(standalone?.updateDocumentTitle));
  if (root.closest(".tile-host")) {
    dom.title.replaceChildren();
    const wrap = dom.toolbar.querySelector<HTMLElement>("[data-role='more-wrap']");
    const menu = dom.toolbar.querySelector<HTMLElement>("[data-role='more-menu']");
    const more = dom.toolbar.querySelector<HTMLButtonElement>("[data-role='more']");
    if (wrap && menu && more) {
      wrap.hidden = false;
      menu.append(dom.blocksBtn, dom.exportBtn, dom.resetBtn);
      more.addEventListener("click", () => {
        const open = !menu.classList.contains("open");
        menu.classList.toggle("open", open);
        more.setAttribute("aria-expanded", String(open));
      }, { signal });
      root.addEventListener("pointerdown", (event) => {
        const target = event.target;
        if (target instanceof Element && target.closest("[data-role='more-wrap']")) return;
        menu.classList.remove("open");
        more.setAttribute("aria-expanded", "false");
      }, { signal });
    }
  }

  const PROJECT = Boolean(port || DATA.project);
  const keys = standalone?.keys ?? null;
  const blocks = DATA.blocks;
  const byId: Record<string, BlockData> = Object.fromEntries(blocks.map(b => [b.id, b]));
  const placed = new Set<string>(PROJECT ? [] : blocks.map(b => b.id));
  const targets: TargetRef[] = targetsOf(DATA);

  const els = mountBlocks(blocks, targets, dom.world, dom.pinsLayer, PROJECT, {
    legacyIds: legacyDom,
    ...(legacyDom ? {} : { svgScope: paneId }),
  });
  const live = (id: string): boolean => Boolean(els[id] && placed.has(id));
  const liveSet = (): Set<string> => new Set(blocks.map(b => b.id).filter(live));

  const pos: Record<string, Pos> = {};
  const rowIndex = buildRowIndex(blocks);
  const measure = createMeasurer(els, rowIndex);
  const W = measure.width;
  const H = measure.height;
  const lineBox = measure.lineBox;
  const rectOf = (id: string): Rect => pureRectOf(pos[id]!, { w: W(id), h: H(id) });
  const targetY = (t: TargetRef): number => {
    if (t.whole) return pureTargetY(t, pos[t.block]!);
    if (t.side) {
      return pureTargetY(t, pos[t.block]!, undefined, {
        [`${t.side}:${t.a}`]: lineBox(t.block, t.a, t.side),
        [`${t.side}:${t.b}`]: lineBox(t.block, t.b, t.side),
      });
    }
    return pureTargetY(t, pos[t.block]!, { [t.a]: lineBox(t.block, t.a), [t.b]: lineBox(t.block, t.b) });
  };
  const overlaps = (): [string, string][] => {
    const ids = Object.keys(pos).filter(id => Boolean(els[id]));
    return pureOverlaps(ids, Object.fromEntries(ids.map(id => [id, rectOf(id)])));
  };
  const autoLayout = (): Record<string, Pos> => {
    const ls = liveSet();
    return pureAutoLayout({
      blocks,
      targets,
      groups: DATA.groups,
      arrange: DATA.arrange,
      metrics: measure.measureAll(ls, targets, DATA.arrange),
      live: ls,
    });
  };
  const placeFresh = (stored: Record<string, Pos> | null | undefined, only?: readonly string[]): void => {
    const ls = liveSet();
    const next = purePlaceFresh(pos, {
      blocksById: byId,
      metrics: measure.measureAll(ls, targets, DATA.arrange),
      live: ls,
      stored,
      bakedLayout: DATA.layout,
      only,
    });
    for (const k of Object.keys(pos)) delete pos[k];
    Object.assign(pos, next);
  };

  let AUTO: Record<string, Pos> | null = null;
  let tour: TourData | null = null;
  let stepIdx = 0;
  let part = 0;
  let stepSet: Set<string> | null = null;
  let started = false;

  const drawWires = (): void => {
    if (disposed) return;
    dom.wires.innerHTML = buildWiresSvg(targets, live, pos, measure.measureAll(liveSet(), targets, DATA.arrange), stepSet);
  };
  const applyPositions = (): void => {
    if (disposed) return;
    applyBlockPositions(pos, els);
    drawWires();
  };
  const renderBlockPanel = (): void => {
    if (!disposed) domRenderBlockPanel(dom, blocks, placed, PROJECT);
  };
  const refreshMarks = (): void => {
    if (!disposed) domRefreshMarks(dom, blocks, targets, els, placed, PROJECT, rowIndex);
  };

  const camera = createCamera({
    root,
    viewport: dom.viewport,
    world: dom.world,
    zoomLabel: dom.zoomLabel,
    toolbar: dom.toolbar,
    tourEl: dom.tour,
    backBtn: dom.backBtn,
    getRect: id => (pos[id] ? rectOf(id) : null),
    getAllIds: () => Object.keys(pos),
    loadView: () => (viewStorage ? viewStorage.load() : initialView ?? null),
    saveView: v => {
      viewStorage?.save(v);
    },
  });
  let fitFn: (ids?: readonly string[]) => void = ids => camera.fit(ids); // overridable by look.mjs via legacy facade

  const splitBridge = standalone?.splitBridge ?? null;
  const resolveOtherPane = (): ((end: ArrowEnd) => void) | null => {
    if (onNavigateOtherPane) return onNavigateOtherPane;
    return splitBridge ? splitBridge.otherPane() : null;
  };

  const arrows = createArrowMenu({
    root,
    menu: dom.arrowmenu,
    wires: dom.wires,
    targets,
    byId,
    els,
    pos,
    width: W,
    height: H,
    lineBox,
    rowIndex,
    toWorld: camera.toWorld,
    viewFor: camera.viewFor,
    currentView: () => ({ ...camera.view }),
    otherPane: resolveOtherPane,
    onGoTo: end => goTo(end),
  });
  const goTo = (end: ArrowEnd, remember = true): void => {
    if (disposed) return;
    camera.goTo(arrows.endView(end), () => arrows.flash(end), remember);
  };

  const overlapsWidget = createOverlapsWidget(
    dom.ovBtn,
    overlaps,
    pair => {
      camera.markTouched();
      fitFn(pair);
      for (const id of pair) arrows.flash({ kind: "block", block: id, author: "pin" });
    },
    () => root.focus({ preventScroll: true }),
  );

  // ---------- pins (store-owned in Project mode, localStorage in standalone review mode) ----------
  let standalonePins: PinData[] = !PROJECT && keys ? loadJson<PinData[]>(keys.pins) || [] : [];
  const pinNoteDrafts = new Map<string, string>();
  const pinNoteTimers = new Map<string, number>();
  let copyPinsTimer = 0;
  let manualCopy: HTMLLabelElement | null = null;
  const clearManualCopy = () => { manualCopy?.remove(); manualCopy = null; };
  signal.addEventListener("abort", clearManualCopy, { once: true });

  const currentPins = (): readonly PinData[] => (projectBridge ? projectBridge.getPins() : standalonePins);

  const nearest = (p: Pos): string => {
    let best: { id: string; d: number } | null = null;
    for (const id of Object.keys(pos)) {
      const d = pointToRectDistance(p, rectOf(id));
      if (!best || d < best.d) best = { id, d };
    }
    let line: string | null = null;
    const kind = best ? byId[best.id]?.kind : undefined;
    if (best && (kind === "code" || kind === "diff")) {
      let bestDy = Infinity;
      const blockEl = els[best.id]!;
      for (const { row, line: n, rowId } of lineRows(blockEl)) {
        const y = pos[best.id]!.y + relTop(row, blockEl) + row.offsetHeight / 2;
        const dy = Math.abs(y - p.y);
        if (dy < bestDy) {
          bestDy = dy;
          line = kind === "diff" ? rowId : n;
        }
      }
    }
    return best ? `${best.d === 0 ? "in" : `near (${Math.round(best.d)} px)`} ${best.id}${line ? (kind === "diff" ? " " + line : " L" + line) : ""}` : "";
  };

  const pinText = (p: PinData): string =>
    `P${p.n} x=${Math.round(p.x)} y=${Math.round(p.y)}, ${nearest(p)}${p.note ? ` — ${p.note}` : ""}`;

  const inTile = root.closest(".tile-host") !== null;
  let noteNewPin: (n: number) => void = () => {};
  const copyPinsLabel = (): string => english ? "Copy pins" : (inTile ? "Копія" : "Скопіювати мітки");
  if (inTile) {
    dom.pinpanel.classList.add("pin-folded");
    dom.copypins.textContent = copyPinsLabel();
    dom.copypins.title = "Скопіювати мітки";
    dom.copypins.setAttribute("aria-label", "Скопіювати мітки");
    dom.clearpins.title = "Очистити мітки";
    dom.clearpins.setAttribute("aria-label", "Очистити мітки");
    const fold = document.createElement("button");
    fold.type = "button";
    fold.dataset.role = "pin-fold";
    fold.setAttribute("aria-expanded", "false");
    fold.setAttribute("aria-label", "Згорнути або розгорнути мітки");
    fold.textContent = "Мітки";
    const heading = dom.pinpanel.querySelector("h2");
    heading?.insertBefore(fold, heading.firstChild);
    const noteFields = (): HTMLInputElement[] => [...dom.pinlist.querySelectorAll<HTMLInputElement>("input")];
    const setPinsFolded = (folded: boolean): void => {
      dom.pinpanel.classList.toggle("pin-folded", folded);
      fold.setAttribute("aria-expanded", folded ? "false" : "true");
      for (const input of noteFields()) {
        if (folded) input.tabIndex = -1;
        else input.removeAttribute("tabindex");
      }
    };
    fold.addEventListener("click", () => {
      setPinsFolded(!dom.pinpanel.classList.contains("pin-folded"));
    }, { signal });
    // A programmatic focus() must open the list. The handler runs before focus() returns,
    // so the field is visible for the keystrokes that follow.
    dom.pinlist.addEventListener("focusin", (event) => {
      if (event.target instanceof HTMLInputElement && dom.pinpanel.classList.contains("pin-folded")) setPinsFolded(false);
    }, { signal });
    let seenPins = -1;
    noteNewPin = (n: number): void => {
      if (seenPins >= 0 && n > seenPins) setPinsFolded(false);
      else if (dom.pinpanel.classList.contains("pin-folded")) {
        for (const input of noteFields()) input.tabIndex = -1;
      }
      seenPins = n;
    };
  }

  const renderPins = (): void => {
    if (disposed) return;
    clearManualCopy();
    renderPinsDom(dom, currentPins(), pinText, PROJECT ? pinNoteDrafts : undefined);
    if (!inTile) return;
    const n = currentPins().length;
    const fold = dom.pinpanel.querySelector<HTMLButtonElement>("[data-role='pin-fold']");
    if (fold) fold.textContent = n ? `Мітки (${n})` : "Мітки";
    noteNewPin(n);
  };

  const addPin = (p: Pos): void => {
    if (disposed) return;
    if (projectBridge) {
      projectBridge.proposePinAdd(p, "");
      return;
    }
    const n = standalonePins.reduce((m, q) => Math.max(m, q.n), 0) + 1;
    standalonePins.push({ n, x: Math.round(p.x), y: Math.round(p.y), note: "" });
    if (keys) saveJson(keys.pins, standalonePins);
    renderPins();
  };

  const flushPinNote = (id: string): void => {
    const t = pinNoteTimers.get(id);
    if (t) {
      clearTimeout(t);
      pinNoteTimers.delete(id);
    }
    const draft = pinNoteDrafts.get(id);
    if (draft === undefined || !projectBridge || disposed) return;
    pinNoteDrafts.delete(id);
    projectBridge.proposePinNote(id, draft);
  };

  dom.pinlist.addEventListener(
    "input",
    e => {
      const input = e.target as HTMLInputElement | null;
      if (!input) return;
      if (projectBridge) {
        const pid = input.dataset.pin;
        if (!pid) return;
        pinNoteDrafts.set(pid, input.value);
        const prev = pinNoteTimers.get(pid);
        if (prev) clearTimeout(prev);
        pinNoteTimers.set(pid, window.setTimeout(() => flushPinNote(pid), 180));
        return;
      }
      const i = input.dataset.i;
      if (i !== undefined && standalonePins[+i]) {
        standalonePins[+i]!.note = input.value;
        if (keys) saveJson(keys.pins, standalonePins);
      }
    },
    { signal },
  );
  dom.pinlist.addEventListener(
    "change",
    e => {
      const input = e.target as HTMLInputElement | null;
      if (projectBridge && input?.dataset.pin) flushPinNote(input.dataset.pin);
    },
    { signal },
  );
  dom.pinlist.addEventListener(
    "blur",
    e => {
      const input = e.target as HTMLInputElement | null;
      if (projectBridge && input?.dataset.pin) flushPinNote(input.dataset.pin);
    },
    { capture: true, signal },
  );
  dom.pinlist.addEventListener(
    "click",
    e => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>("button[data-del]");
      if (!btn) return;
      if (projectBridge) {
        const pid = btn.dataset.pin;
        if (!pid) return;
        const t = pinNoteTimers.get(pid);
        if (t) {
          clearTimeout(t);
          pinNoteTimers.delete(pid);
        }
        pinNoteDrafts.delete(pid);
        projectBridge.proposePinRemove(pid);
        return;
      }
      const i = btn.dataset.del;
      if (i !== undefined) {
        standalonePins.splice(+i, 1);
        if (keys) saveJson(keys.pins, standalonePins);
        renderPins();
      }
    },
    { signal },
  );

  dom.clearpins.addEventListener(
    "click",
    () => {
      if (projectBridge) {
        for (const t of pinNoteTimers.values()) clearTimeout(t);
        pinNoteTimers.clear();
        pinNoteDrafts.clear();
        projectBridge.proposePinsClear();
        return;
      }
      standalonePins = [];
      if (keys) saveJson(keys.pins, standalonePins);
      renderPins();
    },
    { signal },
  );

  dom.copypins.addEventListener(
    "click",
    async () => {
      const text = currentPins().map(pinText).join("\n");
      clearTimeout(copyPinsTimer);
      dom.copypins.textContent = copyPinsLabel();
      clearManualCopy();
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // A sandbox can deny both clipboard APIs. Keep the text selected for
        // manual copying instead of acknowledging a write that never happened.
        if (disposed) return;
        const label = document.createElement("label");
        label.className = "pin-copy-fallback";
        label.textContent = english
          ? "Automatic copy unavailable. Press Ctrl+C or Cmd+C."
          : "Автоматичне копіювання недоступне. Натисніть Ctrl+C або Cmd+C.";
        const ta = document.createElement("textarea");
        ta.readOnly = true;
        ta.value = text;
        label.append(ta);
        dom.pinlist.before(label);
        manualCopy = label;
        ta.focus();
        ta.select();
        try { if (!document.execCommand("copy")) return; }
        catch { return; }
        clearManualCopy();
      }
      if (disposed) return;
      dom.copypins.textContent = english ? "Copied" : inTile ? "Готово" : "Скопійовано";
      copyPinsTimer = window.setTimeout(() => {
        copyPinsTimer = 0;
        if (!disposed) dom.copypins.textContent = copyPinsLabel();
      }, 1200);
    },
    { signal },
  );

  // ---------- project store bridge over CanvasStatePort ----------
  const projectBridge: ProjectBridge | null = port
    ? createProjectBridge({
        port,
        ownsPort,
        ...(legacyImportKeys ? { legacyImportKeys } : {}),
        blocksById: byId,
        els,
        placed,
        getPos: id => pos[id],
        isLive: live,
        getViewCentre: camera.viewCentre,
        onSnapshotApplied: () => {
          refreshMarks();
          start(!started);
        },
        onCommandConfirmed: result => {
          if (result.ok && result.kind === "reset") fitFn();
        },
        onRollback: () => {
          refreshMarks();
          start(false);
        },
        onNotice: (text, retryCmd) => {
          showNotice(dom.notice, text, retryCmd ? () => projectBridge?.getSendCommand()(retryCmd, 0) : undefined);
        },
      })
    : null;

  if (PROJECT && projectBridge) {
    dom.blocksBtn.hidden = false;
    dom.blocksBtn.addEventListener(
      "click",
      () => {
        dom.blockpanel.hidden = !dom.blockpanel.hidden;
        if (!dom.blockpanel.hidden) {
          renderBlockPanel();
          dom.blockfilter.focus();
        }
      },
      { signal },
    );
    dom.blockfilter.addEventListener("input", renderBlockPanel, { signal });
    dom.blockpanel.addEventListener(
      "click",
      e => {
        const b = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-place]");
        if (b?.dataset.place) projectBridge.proposePlace(b.dataset.place);
      },
      { signal },
    );
    dom.world.addEventListener(
      "click",
      e => {
        const u = (e.target as HTMLElement | null)?.closest<HTMLElement>(".unplace");
        if (u?.dataset.block) {
          e.stopPropagation();
          projectBridge.proposeUnplace(u.dataset.block);
          return;
        }
        const a = (e.target as HTMLElement | null)?.closest<HTMLElement>(".addtarget");
        if (a?.dataset.block) {
          e.stopPropagation();
          projectBridge.proposePlace(a.dataset.block);
        }
      },
      { signal },
    );
  }

  // ---------- layout persistence, reset, export & split controls ----------
  const savePositions = (): void => {
    if (!PROJECT && keys) saveJson(keys.layout, pos);
  };

  dom.resetBtn.addEventListener(
    "click",
    () => {
      if (projectBridge) {
        projectBridge.proposeReset();
        return;
      }
      if (keys) dropKey(keys.layout);
      for (const k of Object.keys(pos)) delete pos[k];
      Object.assign(pos, copyPositions(AUTO), copyPositions(DATA.layout));
      placeFresh(null);
      applyPositions();
      overlapsWidget.update();
      fitFn();
    },
    { signal },
  );

  dom.exportBtn.addEventListener(
    "click",
    () => {
      const blob = new Blob(
        [JSON.stringify({ version: 1, review: DATA.review.id, commit: DATA.head, positions: pos }, null, 1)],
        { type: "application/json" },
      );
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "layout.json";
      document.body.appendChild(a);
      a.click();
      window.setTimeout(() => {
        URL.revokeObjectURL(a.href);
        a.remove();
      }, 1000);
    },
    { signal },
  );

  if (PROJECT || !splitBridge) dom.splitBtn.hidden = true; // a project canvas or embedded pane has no standalone split button
  if (inputs.compact || splitBridge?.inPane) {
    root.classList.add("pane");
    if (splitBridge?.inPane) {
      dom.splitBtn.innerHTML = english ? "▣ Single pane <kbd>S</kbd>" : "▣ Одна панель <kbd>S</kbd>";
      dom.splitBtn.title = english ? "Return to one pane" : "Повернутись до однієї панелі";
    }
  }
  if (splitBridge) {
    dom.splitBtn.addEventListener(
      "click",
      e => {
        (e.currentTarget as HTMLElement).blur();
        splitBridge.toggleSplit();
      },
      { signal },
    );
  }

  if (!PROJECT && keys) {
    window.addEventListener(
      "storage",
      e => {
        if (disposed) return;
        if (e.key === keys.layout) {
          const saved = loadJson<Record<string, Pos>>(keys.layout);
          for (const k of Object.keys(pos)) delete pos[k];
          Object.assign(pos, copyPositions(AUTO), copyPositions(DATA.layout), copyPositions(saved));
          for (const k of Object.keys(pos)) if (!live(k)) delete pos[k];
          placeFresh(saved);
          applyPositions();
          overlapsWidget.update();
        } else if (e.key === keys.pins) {
          standalonePins = loadJson<PinData[]>(keys.pins) || [];
          renderPins();
        }
      },
      { signal },
    );
  }

  // ---------- tour UI glue (pure math in pure/tour.ts) ----------
  const TOURS = DATA.tours || [];
  const stepMetrics = (st: TourStepData): Record<string, BlockMeasure> => {
    const m: Record<string, { w: number; h: number; lines?: Record<number, { top: number; h: number }>; sideLines?: Record<string, { top: number; h: number }> }> = {};
    for (const it of stepItems(st)) {
      const cur = (m[it.id] ||= { w: W(it.id), h: H(it.id) });
      if (it.a !== undefined) {
        const bNum = it.b ?? it.a;
        if (it.side) {
          cur.sideLines ||= {};
          cur.sideLines[`${it.side}:${it.a}`] = lineBox(it.id, it.a, it.side);
          cur.sideLines[`${it.side}:${bNum}`] = lineBox(it.id, bNum, it.side);
        } else {
          cur.lines ||= {};
          cur.lines[it.a] = lineBox(it.id, it.a);
          cur.lines[bNum] = lineBox(it.id, bNum);
        }
      }
    }
    return m;
  };
  const stepParts = (st: TourStepData) => pureStepParts(st, pos, stepMetrics(st), camera.area());
  const stepView = (st: TourStepData, p = 0): View =>
    pureStepView(st, p, pos, stepMetrics(st), camera.area()) || { ...camera.view };
  const notifyTourHash = (): void => {
    standalone?.onTourHashChange?.(tour ? tour.id : null, stepIdx);
  };

  const showStep = (i: number, instant = false, p = 0): void => {
    if (disposed || !tour) return;
    const st = tour.steps[i];
    if (!st) return;
    stepIdx = i;
    const nParts = stepParts(st).length;
    part = Math.max(0, Math.min(p, nParts - 1));
    const its = stepItems(st);
    stepSet = new Set(its.map(x => x.id));
    for (const [id, el] of Object.entries(els)) el.classList.toggle("dim", !stepSet.has(id));
    dom.world.querySelectorAll(".ln.tour").forEach(l => l.classList.remove("tour"));
    for (const it of its) {
      if (it.a !== undefined) {
        const bEl = els[it.id];
        if (!bEl) continue;
        for (const ln of linesIn(bEl, it.a, it.b ?? it.a, it.side, rowIndex, it.id)) ln.classList.add("tour");
      }
    }
    drawWires();
    const last = i === tour.steps.length - 1;
    const ti = TOURS.indexOf(tour);
    const nextTour = TOURS[ti + 1];
    dom.tname.textContent = `${english ? "Tour" : "Тур"} ${ti + 1} · ${tour.title}`;
    dom.tcount.textContent =
      `${i + 1} / ${tour.steps.length}` + (nParts > 1 ? (english ? ` · part ${part + 1} of ${nParts}` : ` · частина ${part + 1} з ${nParts}`) : "");
    dom.ttitle.textContent = st.title;
    dom.tcap.textContent = st.caption;
    dom.toursNote.hidden = !st.note;
    dom.toursNote.textContent = st.note || "";
    dom.tprev.disabled = i === 0 && part === 0;
    dom.tnext.textContent = tourNextLabel(part, nParts, last, nextTour ? nextTour.title : null, english);
    dom.steps.innerHTML = tour.steps
      .map((s, k) => `<li data-k="${k}"${k === i ? ' class="cur"' : ""}>${escHtml(s.title)}</li>`)
      .join("");
    notifyTourHash();
    const v = stepView(st, part);
    if (instant) {
      camera.stopAnim();
      Object.assign(camera.view, v);
      camera.applyView();
    } else {
      camera.animateTo(v);
    }
  };

  const startTour = (id: string, i = 0): void => {
    if (disposed) return;
    tour = TOURS.find(t => t.id === id) || null;
    if (!tour) return;
    root.classList.add("touring");
    dom.tours.querySelectorAll<HTMLButtonElement>("button").forEach(b => b.classList.toggle("on", b.dataset.tour === id));
    if (keys) saveJson(keys.toured, true);
    root.classList.remove("show-hint");
    dom.steps.hidden = true;
    showStep(Math.max(0, Math.min(i, tour.steps.length - 1)));
  };

  const exitTour = (): void => {
    if (disposed) return;
    tour = null;
    stepSet = null;
    camera.stopAnim();
    root.classList.remove("touring");
    for (const el of Object.values(els)) el.classList.remove("dim");
    dom.world.querySelectorAll(".ln.tour").forEach(l => l.classList.remove("tour"));
    dom.tours.querySelectorAll("button").forEach(b => b.classList.remove("on"));
    drawWires();
    notifyTourHash();
  };

  if (standalone?.followTourHash) {
    window.addEventListener("hashchange", () => {
      const target = parseTourHash(location.hash);
      if (!target) { if (tour) exitTour(); return; }
      if (target.id === tour?.id && target.stepIndex === stepIdx) return;
      if (TOURS.some(t => t.id === target.id)) startTour(target.id, target.stepIndex);
    }, { signal });
  }

  const nextStep = (): void => {
    if (!tour) return;
    const st = tour.steps[stepIdx];
    if (st && part < stepParts(st).length - 1) return showStep(stepIdx, false, part + 1);
    if (stepIdx < tour.steps.length - 1) return showStep(stepIdx + 1);
    const nt = TOURS[TOURS.indexOf(tour) + 1];
    if (nt) startTour(nt.id);
    else exitTour();
  };

  const prevStep = (): void => {
    if (!tour) return;
    if (part > 0) return showStep(stepIdx, false, part - 1);
    if (stepIdx > 0) showStep(stepIdx - 1);
  };

  const blurThen = (fn: () => void) => (e: Event) => {
    (e.currentTarget as HTMLElement).blur();
    root.focus({ preventScroll: true });
    fn();
  };
  dom.tours.querySelectorAll<HTMLButtonElement>("button").forEach(b => {
    b.addEventListener("click", blurThen(() => b.dataset.tour && startTour(b.dataset.tour)), { signal });
  });
  dom.tnext.addEventListener("click", blurThen(nextStep), { signal });
  dom.tprev.addEventListener("click", blurThen(prevStep), { signal });
  dom.texit.addEventListener(
    "click",
    blurThen(() => {
      exitTour();
      gestures.setMode("pan");
    }),
    { signal },
  );
  dom.tlist.addEventListener("click", blurThen(() => (dom.steps.hidden = !dom.steps.hidden)), { signal });
  dom.steps.addEventListener(
    "click",
    e => {
      const k = (e.target as HTMLElement | null)?.closest<HTMLElement>("li")?.dataset.k;
      if (k !== undefined) {
        dom.steps.hidden = true;
        showStep(+k);
      }
    },
    { signal },
  );

  const placeHint = (): void => {
    if (disposed) return;
    const b = dom.tours.querySelector<HTMLElement>("button");
    const show = Boolean(b && !tour && !(keys && loadJson(keys.toured)) && !standalone?.hideStartHint);
    root.classList.toggle("show-hint", show);
    if (show && b) {
      const rootRect = root.getBoundingClientRect();
      const r = b.getBoundingClientRect();
      const tb = dom.toolbar.getBoundingClientRect();
      dom.starthint.style.left = r.left - rootRect.left + "px";
      dom.starthint.style.top = tb.bottom - rootRect.top + 10 + "px";
    }
  };

  // ---------- gestures ----------
  let releaseHold: (() => void) | null = null;
  const lockEnabled = root.closest(".tile-host") !== null
    ? false
    : (inputs.blockDragLock ?? Boolean(standalone && !standalone.inWorkspace));
  const modeCompact = dom.toolbar.querySelector<HTMLButtonElement>("[data-role='mode-compact']");
  const modeLabel: Record<string, string> = english ? { pan: "Pan", copy: "Copy", pin: "Pins" } : { pan: "Рух", copy: "Копія", pin: "Мітки" };
  const gestures = createGestures({
    root,
    viewport: dom.viewport,
    world: dom.world,
    modeButtons: dom.modeButtons,
    lockButton: dom.lockBtn,
    blockDragLock: lockEnabled,
    banner: dom.banner,
    els,
    pos,
    view: camera.view,
    isProject: PROJECT,
    getDragExpect: id => (projectBridge ? projectBridge.getDragExpect(id) : null),
    onDragInterimSave: savePositions,
    onDragCommit: (id, to, expect) => {
      if (projectBridge) projectBridge.proposeMove(id, to, expect);
      else savePositions();
    },
    // Manual priority: while the reader drags, a port that supports it keeps other writers of this canvas waiting.
    onDragStart: id => {
      releaseHold?.();
      releaseHold = projectBridge && port?.hold ? port.hold(id) : null;
    },
    onDragEnd: () => {
      const release = releaseHold;
      releaseHold = null;
      release?.();
    },
    onDrawWires: drawWires,
    onApplyPositions: applyPositions,
    onUpdateOverlaps: overlapsWidget.update,
    onTouched: camera.markTouched,
    onStopAnim: camera.stopAnim,
    onZoomAt: camera.zoomAt,
    onPanBy: camera.panBy,
    onToWorld: camera.toWorld,
    onFit: () => fitFn(),
    onGoBack: camera.goBack,
    onToggleSplit: () => splitBridge?.toggleSplit(),
    isMenuOpen: arrows.isOpen,
    onCloseMenu: arrows.close,
    onArrowClick: arrows.openFromElement,
    onPinClick: addPin,
    isTourActive: () => Boolean(tour),
    onTourNext: nextStep,
    onTourPrev: prevStep,
    onTourExit: exitTour,
    onMode: mode => {
      if (modeCompact) modeCompact.textContent = modeLabel[mode] ?? "Рух";
    },
  });

  // ---------- lifecycle & container resize ----------
  dom.fitBtn.addEventListener("click", blurThen(() => fitFn()), { signal });
  modeCompact?.addEventListener("click", () => {
    const order = ["pan", "copy", "pin"];
    const cur = dom.modeButtons.find(b => b.getAttribute("aria-pressed") === "true")?.dataset.mode ?? "pan";
    const next = order[(order.indexOf(cur) + 1) % order.length] ?? "pan";
    dom.modeButtons.find(b => b.dataset.mode === next)?.click();
  }, { signal });
  const focusIds = (): string[] => (initialFocus || []).filter(id => Boolean(pos[id]));

  const initRect = root.getBoundingClientRect();
  let lastW = initRect.width;
  let lastH = initRect.height;
  // Outside the tiling host this matches the pre-tiling rule: the storage object counts
  // even when it has nothing saved yet. Inside the host, only a view that actually restored.
  const hasSavedView = Boolean(viewStorage || initialView);
  let savedRestored = false;
  let didInitialFit = false;
  const paneReady = (): boolean => {
    const r = root.getBoundingClientRect();
    return r.width > 40 && r.height > 40;
  };
  const inTileHost = (): boolean => root.closest(".tile-host") !== null;
  const applyTightChrome = (tight: boolean): void => {
    root.classList.toggle("pane-tight", inTileHost() && tight);
  };
  const fitIfReady = (): void => {
    if (!inTileHost() || savedRestored || camera.isTouched() || didInitialFit || !paneReady()) return;
    fitFn(focusIds());
    didInitialFit = true;
  };

  const resize = (): void => {
    if (disposed) return;
    const r = root.getBoundingClientRect();
    const preserve = standalone?.keepCentreOnResize && started && !tour && lastW > 0 && lastH > 0;
    if (preserve) {
      camera.view.x += (r.width - lastW) / 2;
      camera.view.y += (r.height - lastH) / 2;
    }
    lastW = r.width;
    lastH = r.height;
    applyTightChrome(r.width > 0 && r.width < 480);
    measure.clear();
    if (started) {
      drawWires();
      camera.applyView();
    }
    placeHint();
    if (tour) {
      const st = tour.steps[stepIdx];
      if (st) camera.animateTo(stepView(st, part));
    } else if (inTileHost()) {
      if (started) fitIfReady();
    } else if (legacyDom && !hasSavedView) {
      fitFn(focusIds());
    } else if (!legacyDom && !preserve && started && !hasSavedView && !camera.isTouched()) {
      fitFn(focusIds());
    }
  };

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      const r = root.getBoundingClientRect();
      if (Math.abs(r.width - lastW) > 0.5 || Math.abs(r.height - lastH) > 0.5) {
        resize();
      }
    });
    resizeObserver.observe(root);
  }
  if (legacyDom) {
    window.addEventListener("resize", resize, { signal });
  }

  function start(refit = true): void {
    if (disposed) return;
    started = true;
    measure.clear();
    for (const k of Object.keys(pos)) delete pos[k];
    AUTO = autoLayout();
    const stored = projectBridge ? projectBridge.manualPositions() : keys ? loadJson<Record<string, Pos>>(keys.layout) : null;
    Object.assign(pos, copyPositions(AUTO), copyPositions(DATA.layout), copyPositions(stored));
    const justPlaced: string[] = [];
    if (projectBridge) {
      for (const [id, p] of Object.entries(projectBridge.preferred)) {
        // Only apply view-centre fallback if the store did not restore a remembered manual position.
        if (live(id) && !(stored && stored[id])) {
          pos[id] = { ...p };
          justPlaced.push(id);
        }
        delete projectBridge.preferred[id];
      }
    }
    for (const k of Object.keys(pos)) if (!live(k)) delete pos[k];
    placeFresh(stored);
    if (justPlaced.length) placeFresh(null, justPlaced);
    applyPositions();
    renderPins();
    overlapsWidget.update();
    if (tour) showStep(stepIdx, true);
    else if (inTileHost()) {
      if (camera.restoreSavedView()) savedRestored = true;
      else if (refit) fitIfReady();
    } else if (!camera.restoreSavedView() && refit) fitFn(focusIds());
    placeHint();
  }

  const authorOfBlock = (id: string): string => {
    const b = byId[id];
    if (!b) return "code";
    if (b.kind === "comment") return b.author;
    if (b.kind === "diff") return "code";
    return b.kind;
  };

  const focus = (target: FocusTarget, opts: FocusOptions = {}): boolean => {
    if (disposed) return false;
    let end: ArrowEnd;
    if (typeof target === "string") {
      if (!live(target) || !pos[target]) return false;
      end = { kind: "block", block: target, author: authorOfBlock(target) };
    } else if (isArrowEnd(target)) {
      const id = target.kind === "comment" ? target.from : target.block;
      if (!live(id) || !pos[id]) return false;
      end = target;
    } else {
      if (!live(target.block) || !pos[target.block]) return false;
      end = target.lines
        ? { kind: "code", block: target.block, ...(target.side ? { side: target.side } : {}), a: target.lines[0], b: target.lines[1], author: authorOfBlock(target.block) }
        : { kind: "block", block: target.block, author: authorOfBlock(target.block) };
    }
    camera.markTouched();
    const v = arrows.endView(end);
    const shouldFlash = opts.flash !== false;
    if (opts.instant) {
      camera.stopAnim();
      Object.assign(camera.view, v);
      camera.applyView();
      if (shouldFlash) arrows.flash(end);
    } else {
      camera.goTo(v, shouldFlash ? () => arrows.flash(end) : undefined, opts.remember !== false);
    }
    return true;
  };

  const dispose = (): void => {
    if (disposed) return;
    // Flush any debounced pin note edits before unsubscribing so closing a pane never loses typed text.
    for (const pid of [...pinNoteDrafts.keys()]) flushPinNote(pid);
    disposed = true;
    resizeObserver?.disconnect();
    resizeObserver = null;
    for (const t of pinNoteTimers.values()) clearTimeout(t);
    pinNoteTimers.clear();
    pinNoteDrafts.clear();
    clearTimeout(copyPinsTimer);
    copyPinsTimer = 0;
    gestures.dispose();
    arrows.dispose();
    camera.dispose();
    overlapsWidget.dispose();
    projectBridge?.dispose();
    splitBridge?.dispose();
    ac.abort();
    for (const a of DATA.authors) root.style.removeProperty(`--au-${a.key}`);
    cleanupCanvasDom(root, legacyDom);
  };

  if (inputs.onLegacyHandles) {
    inputs.onLegacyHandles({
      blocks,
      byId,
      els,
      placed,
      live,
      targets,
      pos,
      W,
      H,
      rectOf,
      overlaps,
      lineBox,
      targetY,
      ovBtn: dom.ovBtn,
      vp: dom.viewport,
      view: camera.view,
      trail: camera.trail,
      applyView: camera.applyView,
      applyPositions,
      savePositions,
      updateOverlaps: overlapsWidget.update,
      stopTourAnim: camera.stopAnim,
      pinText,
      addPin,
      menuOpen: arrows.isOpen,
      goBack: camera.goBack,
      otherPane: resolveOtherPane,
      toggleSplit: () => splitBridge?.toggleSplit(),
      renderBlockPanel,
      projectBridge,
      getAuto: () => AUTO,
      getMode: gestures.getMode,
      getDrag: gestures.getDrag,
      getPins: currentPins,
      getFit: () => fitFn,
      setFit: fn => {
        fitFn = fn;
      },
    });
  }

  // Connect state port AFTER all local bindings (and legacy handles) are initialized.
  if (projectBridge) projectBridge.connect();
  else start();

  if (standalone?.initialTour) startTour(standalone.initialTour.id, standalone.initialTour.stepIndex);

  const stateReady = projectBridge ? projectBridge.stateReady : Promise.resolve();
  const ready = Promise.all([document.fonts ? document.fonts.ready : Promise.resolve(), stateReady]).then(() => {
    if (disposed) return;
    refreshMarks();
    start(!camera.isTouched() && !(standalone?.holdInitialView?.() ?? false));
  });

  return {
    paneId,
    root,
    ready,
    focus,
    fit: ids => fitFn(ids),
    goBack: camera.goBack,
    resize,
    getView: () => ({ ...camera.view }),
    getSnapshot: () => (projectBridge ? projectBridge.getConfirmed() : null),
    setTheme,
    dispose,
  };
}

export { meets };
