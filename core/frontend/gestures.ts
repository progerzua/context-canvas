// Gesture & interaction mode controller: owns pane-local mode ("pan" | "copy" | "pin") and drag preview.
// Hotkeys apply strictly to the active (focused) pane; text inputs are protected from hotkeys;
// copy mode intercepts only selections inside this pane's world.
import { english } from "./static-ui.js";
import { wheelGesture, wheelMode } from "./pure/wheel.js";
import type { Pos, View } from "./pure/types.js";

export type Mode = "pan" | "copy" | "pin";

export interface DragPreview {
  id: string;
  pid: number;
  sx: number;
  sy: number;
  ox: number;
  oy: number;
  expect: Pos | null;
  saved?: number;
}

export interface GesturesOptions {
  root: HTMLElement;
  viewport: HTMLElement;
  world: HTMLElement;
  modeButtons: readonly HTMLButtonElement[];
  lockButton?: HTMLButtonElement | null;
  /** When true (Static Canvas outside Workspace), block dragging starts locked behind a pane-local toggle. */
  blockDragLock?: boolean;
  onLockChange?: (locked: boolean) => void;
  banner: HTMLElement;
  els: Readonly<Record<string, HTMLElement>>;
  pos: Record<string, Pos>;
  view: View;
  isProject: boolean;
  getDragExpect: (id: string) => Pos | null;
  onDragInterimSave: () => void;
  onDragCommit: (id: string, to: Pos, expect: Pos | null) => void;
  /** A block drag starts / ends (dropped: true after onDragCommit; false when cancelled or disposed). */
  onDragStart?: (id: string) => void;
  onDragEnd?: (id: string, dropped: boolean) => void;
  onDrawWires: () => void;
  onApplyPositions: () => void;
  onUpdateOverlaps: () => void;
  onTouched: () => void;
  onStopAnim: () => void;
  onZoomAt: (clientX: number, clientY: number, factor: number) => void;
  onPanBy: (dx: number, dy: number) => void;
  onToWorld: (clientX: number, clientY: number) => Pos;
  onFit: () => void;
  onGoBack: () => void;
  onToggleSplit: () => void;
  isMenuOpen: () => boolean;
  onCloseMenu: () => void;
  onArrowClick: (target: EventTarget | null, clientX: number, clientY: number) => void;
  onPinClick: (worldPos: Pos) => void;
  isTourActive: () => boolean;
  onTourNext: () => void;
  onTourPrev: () => void;
  onTourExit: () => void;
  /** Fired for every mode change, including hotkeys and leaving a tour. */
  onMode?: (mode: Mode) => void;
}

export interface GesturesController {
  getMode(): Mode;
  setMode(m: Mode): void;
  isLocked(): boolean;
  setLocked(locked: boolean): void;
  getDrag(): DragPreview | null;
  cancelDrag(): void;
  dispose(): void;
}

const BANNER: Record<Mode, string> = english ? {
  pan: "",
  copy: "Select code and press Ctrl+C or Cmd+C · drag empty space to pan · Esc to return",
  pin: "Click to place a pin · drag to pan · Esc to return",
} : {
  pan: "",
  copy: "Копіювання: виділяй код і тисни Cmd+C · рух лише по порожньому полю · Esc — назад",
  pin: "Мітки: клік ставить мітку · перетягування рухає полотно · Esc — назад",
};

const TEXT_INPUT_SEL = "input, textarea, select, [contenteditable='true']";

export function createGestures(opts: GesturesOptions): GesturesController {
  const {
    root,
    viewport,
    world,
    modeButtons,
    lockButton,
    blockDragLock = false,
    onLockChange,
    banner,
    els,
    pos,
    view,
    isProject,
    getDragExpect,
    onDragInterimSave,
    onDragCommit,
    onDragStart,
    onDragEnd,
    onDrawWires,
    onApplyPositions,
    onUpdateOverlaps,
    onTouched,
    onStopAnim,
    onZoomAt,
    onPanBy,
    onToWorld,
    onFit,
    onGoBack,
    onToggleSplit,
    isMenuOpen,
    onCloseMenu,
    onArrowClick,
    onPinClick,
    isTourActive,
    onTourNext,
    onTourPrev,
    onTourExit,
    onMode,
  } = opts;

  const ac = new AbortController();
  const { signal } = ac;
  let disposed = false;

  let mode: Mode = "pan";
  let locked = Boolean(blockDragLock);
  const pts = new Map<number, Pos>();
  let pinch: { d: number; mx: number; my: number } | null = null;
  let drag: DragPreview | null = null;
  let press: { x: number; y: number; moved: boolean; target: EventTarget | null } | null = null;
  let wireFrame = 0;

  const focusPane = (): void => {
    try {
      if (!root.contains(document.activeElement)) root.focus({ preventScroll: true });
    } catch {}
  };

  const isPaneActive = (eventTarget: Element | null): boolean => {
    if (drag) return true; // active drag in this pane always receives Escape
    if (eventTarget && root.contains(eventTarget)) return true;
    const ae = document.activeElement;
    if (ae && root.contains(ae)) return true;
    // Legacy full-page mode: body.canvas-root stays active when focus is on html or unset.
    if (root === document.body && (!ae || ae === document.documentElement)) return true;
    return false;
  };

  const setMode = (m: Mode): void => {
    if (disposed) return;
    mode = m;
    root.classList.toggle("mode-copy", m === "copy");
    root.classList.toggle("mode-pin", m === "pin");
    for (const b of modeButtons) {
      b.setAttribute("aria-pressed", String(b.dataset.mode === m));
    }
    banner.textContent = BANNER[m] || "";
    if (m !== "copy") {
      try {
        const sel = window.getSelection();
        if (sel && sel.rangeCount && root.contains(sel.getRangeAt(0).commonAncestorContainer)) {
          sel.removeAllRanges();
        }
      } catch {}
    }
    onMode?.(m);
  };

  for (const b of modeButtons) {
    b.addEventListener(
      "click",
      () => {
        const m = b.dataset.mode;
        if (m === "pan" || m === "copy" || m === "pin") setMode(m);
        root.focus({ preventScroll: true });
      },
      { signal },
    );
  }

  // Escape or a cancelled gesture during a drag: restore the block's starting position and send nothing.
  const cancelDrag = (): void => {
    if (!drag) return;
    const id = drag.id;
    els[id]?.classList.remove("lifted");
    pos[id] = { x: drag.ox, y: drag.oy };
    drag = null;
    if (!disposed) {
      onApplyPositions();
      onUpdateOverlaps();
    }
    onDragEnd?.(id, false);
  };

  const syncLock = (): void => {
    if (!blockDragLock) {
      root.classList.remove("drag-locked");
      if (lockButton) lockButton.hidden = true;
      return;
    }
    root.classList.toggle("drag-locked", locked);
    if (!lockButton) return;
    lockButton.hidden = false;
    lockButton.setAttribute("aria-pressed", String(locked));
    lockButton.textContent = locked
      ? (english ? "🔒 Locked" : "🔒 Закріплено")
      : (english ? "🔓 Unlocked" : "🔓 Відімкнено");
    lockButton.title = locked
      ? (english
        ? "Blocks are locked — dragging a header pans the camera. Click to allow moving blocks (source files are not modified)."
        : "Блоки закріплено — перетягування заголовка рухає камеру. Натисни, щоб дозволити рух блоків (початкові файли не змінюються).")
      : (english
        ? "Block dragging is unlocked — drag a block header in Pan mode to move it. Click to lock again (source files are not modified)."
        : "Рух блоків дозволено — тягни блок за заголовок у режимі «Рух». Натисни, щоб знову закріпити (початкові файли не змінюються).");
  };

  const setLocked = (next: boolean): void => {
    if (disposed || !blockDragLock) return;
    const want = Boolean(next);
    if (want && drag) cancelDrag();
    locked = want;
    syncLock();
    onLockChange?.(locked);
  };

  syncLock();
  if (lockButton && blockDragLock) {
    lockButton.addEventListener("click", () => {
      setLocked(!locked);
    }, { signal });
  }

  const pref = "context-canvas:wheel-mode";
  const classify = wheelGesture();
  const picker = document.createElement("select");
  picker.className = "wheel-mode";
  picker.setAttribute("aria-label", english ? "Navigation · Auto / Trackpad / Mouse" : "Навігація · Auto / Trackpad / Mouse");
  picker.title = english ? "Auto detects the gesture. Trackpad pans with two fingers. Pinch or Ctrl-scroll to zoom. Mouse zooms with the wheel." : "Auto — автоматично. Trackpad — рух двома пальцями, масштаб щипком або Ctrl + прокрутка. Mouse — масштаб коліщатком.";
  for (const name of ["Auto", "Trackpad", "Mouse"]) picker.add(new Option(name, name.toLowerCase()));
  try { picker.value = wheelMode(localStorage.getItem(pref)); } catch {}
  const group = document.createElement("span");
  group.className = "seg wheel-buttons";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", english ? "Navigation" : "Навігація");
  group.title = picker.title;
  const buttons = Array.from(picker.options, option => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.text;
    button.value = option.value;
    button.addEventListener("click", () => choose(option.value), { signal });
    group.append(button);
    return button;
  });
  const sync = (value: unknown) => {
    picker.value = wheelMode(value);
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.value === picker.value));
  };
  function choose(value: string): void {
    try { localStorage.setItem(pref, value); } catch {}
    window.dispatchEvent(new CustomEvent(pref, { detail: value }));
  }
  sync(picker.value);
  picker.addEventListener("change", () => {
    choose(picker.value);
    root.focus({ preventScroll: true });
  }, { signal });
  window.addEventListener(pref, e => sync((e as CustomEvent).detail), { signal });
  window.addEventListener("storage", e => {
    if (e.key === pref || e.key === null) sync(e.newValue);
  }, { signal });
  const toolbar = root.querySelector('[data-role="toolbar"]');
  if (root.closest(".tile-host")) root.append(picker);
  else toolbar?.querySelector('[data-role="zoom"]')?.after(picker, group);
  signal.addEventListener("abort", () => { picker.remove(); group.remove(); }, { once: true });

  viewport.addEventListener(
    "wheel",
    e => {
      e.preventDefault();
      if (!(document.activeElement instanceof Element && document.activeElement.closest(TEXT_INPUT_SEL))) {
        focusPane();
      }
      onTouched();
      onStopAnim();
      onCloseMenu();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport.clientHeight : 1;
      if (classify(wheelMode(picker.value), e) === "pan") {
        onPanBy(-e.deltaX * unit, -e.deltaY * unit);
      } else {
        onZoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015)));
      }
    },
    { passive: false, signal },
  );

  window.addEventListener(
    "keydown",
    e => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest(TEXT_INPUT_SEL)) return;
      if (!isPaneActive(target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (drag && e.code === "Escape") {
        cancelDrag();
        e.preventDefault();
        return;
      }
      if (isMenuOpen()) {
        if (e.code === "Escape") {
          onCloseMenu();
          e.preventDefault();
        }
        return;
      }
      if (e.code === "Backspace" || e.code === "BracketLeft") {
        e.preventDefault();
        onGoBack();
        return;
      }
      // e.code is the physical key, so shortcuts work under Ukrainian keyboard layout too.
      if (isTourActive()) {
        if (e.code === "ArrowRight" || e.code === "Space" || e.code === "PageDown") {
          e.preventDefault();
          onTourNext();
          return;
        }
        if (e.code === "ArrowLeft" || e.code === "PageUp") {
          e.preventDefault();
          onTourPrev();
          return;
        }
        if (e.code === "Escape") {
          onTourExit();
          setMode("pan");
          return;
        }
      }
      if (e.code === "Escape") setMode("pan");
      else if (e.code === "KeyC") setMode(mode === "copy" ? "pan" : "copy");
      else if (e.code === "KeyP") setMode(mode === "pin" ? "pan" : "pin");
      else if (e.code === "KeyF") onFit();
      else if (e.code === "KeyS" && !isProject) onToggleSplit();
    },
    { signal },
  );

  // Copy only the code text in THIS pane: no line numbers, no +/- markers, no tags (those live in ::before anyway).
  document.addEventListener(
    "copy",
    e => {
      if (mode !== "copy") return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return;
      const r = sel.getRangeAt(0);
      if (!root.contains(r.commonAncestorContainer)) return;
      const lines = [...world.querySelectorAll<HTMLElement>(".ln")].filter(ln => {
        if (!r.intersectsNode(ln)) return false;
        if (r.endContainer === ln && r.endOffset === 0) return false;
        const c = ln.querySelector<HTMLElement>(".code");
        if (c && r.endContainer === c && r.endOffset === 0 && r.startContainer !== c && (c.textContent || "").length > 0) return false;
        return true;
      });
      if (!lines.length) return;
      const cut = (codeEl: HTMLElement, node: Node, off: number): number => {
        const pre = document.createRange();
        pre.setStart(codeEl, 0);
        pre.setEnd(node, off);
        return pre.toString().length;
      };
      const out = lines.map(ln => {
        const c = ln.querySelector<HTMLElement>(".code");
        if (!c) return "";
        const raw = c.textContent || "";
        const t = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        const s = c.contains(r.startContainer) ? cut(c, r.startContainer, r.startOffset) : 0;
        const en = c.contains(r.endContainer) ? cut(c, r.endContainer, r.endOffset) : t.length;
        return t.slice(s, en);
      });
      e.clipboardData?.setData("text/plain", out.join("\n"));
      e.preventDefault();
    },
    { signal },
  );

  viewport.addEventListener(
    "pointerdown",
    e => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      focusPane();
      onStopAnim();
      onTouched();
      onCloseMenu();
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest(".unplace, .addtarget")) return;
      const header = target?.closest(".bh");
      const block = target?.closest<HTMLElement>(".block");
      const canDragBlock = !locked && (!blockDragLock || mode === "pan");
      if (canDragBlock && header && block && pts.size === 0) {
        const id = block.dataset.block || block.id.slice(2);
        const start = pos[id];
        if (!start) return;
        drag = {
          id,
          pid: e.pointerId,
          sx: e.clientX,
          sy: e.clientY,
          ox: start.x,
          oy: start.y,
          expect: getDragExpect(id),
        };
        try {
          window.focus();
          root.focus({ preventScroll: true });
        } catch {}
        block.classList.add("lifted");
        onDragStart?.(id);
        viewport.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      if (mode === "copy" && block) return;
      viewport.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      press = pts.size === 1 ? { x: e.clientX, y: e.clientY, moved: false, target: e.target } : null;
      viewport.classList.add("dragging");
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        if (a && b) {
          pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
        }
      }
    },
    { signal },
  );

  viewport.addEventListener(
    "pointermove",
    e => {
      if (drag && e.pointerId === drag.pid) {
        const next: Pos = {
          x: Math.round(drag.ox + (e.clientX - drag.sx) / view.s),
          y: Math.round(drag.oy + (e.clientY - drag.sy) / view.s),
        };
        pos[drag.id] = next;
        const el = els[drag.id];
        if (el) {
          el.style.left = next.x + "px";
          el.style.top = next.y + "px";
        }
        if (!wireFrame) {
          wireFrame = requestAnimationFrame(() => {
            wireFrame = 0;
            if (!disposed) onDrawWires();
          });
        }
        if (!blockDragLock) {
          const now = performance.now();
          if (now - (drag.saved || 0) > 120) {
            drag.saved = now;
            onDragInterimSave();
          }
        }
        return;
      }
      const prev = pts.get(e.pointerId);
      if (!prev) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) press.moved = true;
      if (pts.size === 1) {
        onPanBy(e.clientX - prev.x, e.clientY - prev.y);
      } else if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()];
        if (a && b) {
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          onPanBy(mx - pinch.mx, my - pinch.my);
          onZoomAt(mx, my, d / pinch.d);
          pinch = { d, mx, my };
        }
      }
    },
    { signal },
  );

  const up = (e: PointerEvent): void => {
    if (drag && e.pointerId === drag.pid) {
      els[drag.id]?.classList.remove("lifted");
      if (e.type === "pointercancel") {
        cancelDrag();
        return;
      }
      const cur = pos[drag.id];
      const committed = drag;
      drag = null;
      if (cur) onDragCommit(committed.id, { x: Math.round(cur.x), y: Math.round(cur.y) }, committed.expect);
      onDragEnd?.(committed.id, true);
      onUpdateOverlaps();
      return;
    }
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (!pts.size) viewport.classList.remove("dragging");
    if (press && !press.moved && e.type === "pointerup") {
      if (mode === "pin") onPinClick(onToWorld(e.clientX, e.clientY));
      else if (mode === "pan") onArrowClick(press.target, e.clientX, e.clientY);
    }
    press = null;
  };
  viewport.addEventListener("pointerup", up, { signal });
  viewport.addEventListener("pointercancel", up, { signal });

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (wireFrame) cancelAnimationFrame(wireFrame);
    wireFrame = 0;
    if (drag) {
      const id = drag.id;
      els[id]?.classList.remove("lifted");
      drag = null;
      onDragEnd?.(id, false);
    }
    pts.clear();
    pinch = null;
    press = null;
    viewport.classList.remove("dragging");
    root.classList.remove("drag-locked");
    ac.abort();
  };

  return {
    getMode: () => mode,
    setMode,
    isLocked: () => locked,
    setLocked,
    getDrag: () => drag,
    cancelDrag,
    dispose,
  };
}
