// Arrow menu popup, SVG curve distance projection, and arrival flash animations.
// Positioned strictly inside the pane's own root container using local coordinates.
import { english } from "./static-ui.js";
import { clampPopupPos, toLocalPoint } from "./pure/geometry.js";
import { linesIn, refAnchor } from "./line-locator.js";
import { targetAt } from "./pure/targets.js";
import { rangeLabel, type Side } from "../state/dist/address.js";
import type { ArrowEnd, ArrowSide, BlockData, LineBox, Pos, TargetRef, View } from "./pure/types.js";
import { endBounds, endLabel, endOf } from "./pure/wires.js";

export interface ArrowMenuOptions {
  root: HTMLElement;
  menu: HTMLElement;
  wires: SVGSVGElement;
  targets: readonly TargetRef[];
  byId: Readonly<Record<string, BlockData>>;
  els: Readonly<Record<string, HTMLElement>>;
  pos: Readonly<Record<string, Pos>>;
  width: (id: string) => number;
  height: (id: string) => number;
  lineBox: (id: string, line: number, side?: Side) => LineBox;
  rowIndex?: ReadonlyMap<string, string>;
  toWorld: (clientX: number, clientY: number) => Pos;
  viewFor: (r: { x0: number; y0: number; x1: number; y1: number }) => View;
  currentView: () => View;
  otherPane: () => ((end: ArrowEnd) => void) | null;
  onGoTo: (end: ArrowEnd) => void;
}

export interface ArrowMenuController {
  isOpen(): boolean;
  close(): void;
  open(t: TargetRef | undefined, side: ArrowSide, clientX: number, clientY: number): void;
  openFromElement(el: EventTarget | null, clientX: number, clientY: number): void;
  endView(end: ArrowEnd): View;
  flash(end: ArrowEnd): void;
  dispose(): void;
}

const fmtPx = (n: number): string => Math.round(n).toLocaleString("uk-UA") + " px";

export function createArrowMenu(opts: ArrowMenuOptions): ArrowMenuController {
  const { root, menu, wires, targets, byId, els, pos, width, height, lineBox, rowIndex, toWorld, viewFor, currentView, otherPane, onGoTo } = opts;
  const ac = new AbortController();
  let disposed = false;
  menu.addEventListener(
    "keydown",
    (event) => {
      if (event.code !== "Enter" && event.code !== "Space") return;
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      if (!button || !menu.contains(button)) return;
      event.preventDefault();
      button.click();
    },
    { signal: ac.signal },
  );

  const isOpen = (): boolean => menu.classList.contains("open");
  const close = (): void => {
    menu.classList.remove("open");
  };

  const endDistances = (t: TargetRef, clientX: number, clientY: number): { comment: number; code: number } => {
    const path = wires.querySelector<SVGGeometryElement>(`.hit[data-ti="${targets.indexOf(t)}"]`);
    if (!path) return { comment: 0, code: 0 };
    const p = toWorld(clientX, clientY);
    const L = path.getTotalLength();
    const N = 240;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i <= N; i++) {
      const q = path.getPointAtLength((L * i) / N);
      const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = (L * i) / N;
      }
    }
    return { comment: best, code: L - best };
  };

  const open = (t: TargetRef | undefined, _side: ArrowSide, clientX: number, clientY: number): void => {
    if (disposed || !t) return;
    const fromBlock = byId[t.from];
    if (!fromBlock) return;
    const dist = endDistances(t, clientX, clientY);
    const ends: ArrowSide[] = (["comment", "code"] as const).slice().sort((a, b) => dist[b] - dist[a]);
    const other = otherPane();
    const label = (side: ArrowSide): string => endLabel(t, side, fromBlock.kind, english);
    let html = `<div class="am-h">${t.from} → ${t.block}${t.whole ? "" : ` · ${t.side ? t.side + " " : ""}` + rangeLabel(t)} · ${english ? "arrow length" : "довжина стрілки"} ${fmtPx(dist.comment + dist.code)}</div>`;
    html += ends.map(e => `<button type="button" data-go="${e}">↦ ${english ? "Go to" : "До:"} ${label(e)}<span class="k">${fmtPx(dist[e])}</span></button>`).join("");
    if (other) {
      html +=
        `<hr>` +
        ends.map(e => `<button type="button" data-pane="${e}">⧉ ${english ? "Other pane ·" : "В іншій панелі:"} ${label(e)}<span class="k">${fmtPx(dist[e])}</span></button>`).join("");
    }
    menu.innerHTML = html;
    menu.style.setProperty("--c", `var(--au-${t.author})`);
    menu.classList.add("open");
    const rootRect = root.getBoundingClientRect();
    const local = toLocalPoint(clientX, clientY, { x: rootRect.left, y: rootRect.top });
    const r = menu.getBoundingClientRect();
    const p = clampPopupPos(local.x, local.y, { w: r.width, h: r.height }, { w: rootRect.width, h: rootRect.height });
    menu.style.left = p.x + "px";
    menu.style.top = p.y + "px";
    menu.onclick = e => {
      const b = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>("button");
      if (!b) return;
      close();
      root.focus({ preventScroll: true });
      if (b.dataset.go === "comment" || b.dataset.go === "code") onGoTo(endOf(t, b.dataset.go));
      else if ((b.dataset.pane === "comment" || b.dataset.pane === "code") && other) other(endOf(t, b.dataset.pane));
    };
    menu.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  };

  const openFromElement = (target: EventTarget | null, clientX: number, clientY: number): void => {
    const el = target instanceof Element ? target : null;
    if (!el || !root.contains(el)) return;
    const hit = el.closest<HTMLElement>("[data-ti]");
    if (hit) {
      const ti = +(hit.dataset.ti || "-1");
      const side: ArrowSide = hit.dataset.side === "comment" ? "comment" : "code";
      open(targets[ti], side, clientX, clientY);
      return;
    }
    const tag = el.closest<HTMLElement>(".tag");
    if (tag) {
      open(
        targetAt(targets, tag.dataset.t, tag.dataset.ref),
        "code",
        clientX,
        clientY,
      );
      return;
    }
    const ref = el.closest<HTMLElement>(".ref");
    if (ref) {
      const fromBlock = ref.closest<HTMLElement>(".block");
      if (!fromBlock) return;
      const from = fromBlock.dataset.block || fromBlock.id.slice(2);
      open(
        targetAt(targets, from, ref.dataset.ref),
        "comment",
        clientX,
        clientY,
      );
    }
  };

  const endView = (end: ArrowEnd): View => {
    const id = end.kind === "comment" ? end.from : end.block;
    const lines = end.kind === "code" && !end.side
      ? { [end.a]: lineBox(end.block, end.a), [end.b]: lineBox(end.block, end.b) }
      : undefined;
    const sideLines = end.kind === "code" && end.side
      ? {
          [`${end.side}:${end.a}`]: lineBox(end.block, end.a, end.side),
          [`${end.side}:${end.b}`]: lineBox(end.block, end.b, end.side),
        }
      : undefined;
    const r = endBounds(end, pos, {
      [id]: { w: width(id), h: height(id), ...(lines ? { lines } : {}), ...(sideLines ? { sideLines } : {}) },
    });
    return r ? viewFor(r) : currentView();
  };

  const flash = (end: ArrowEnd): void => {
    if (disposed) return;
    const color = `var(--au-${end.author})`;
    if (end.kind === "block") {
      const el = els[end.block];
      if (!el) return;
      el.style.setProperty("--fc2", color);
      el.classList.remove("flash-block");
      void el.offsetWidth;
      el.classList.add("flash-block");
      return;
    }
    if (end.kind === "code") {
      const el = els[end.block];
      if (!el) return;
      for (const ln of linesIn(el, end.a, end.b, end.side, rowIndex, end.block)) {
        ln.style.setProperty("--fc2", color);
        ln.classList.remove("flash");
        void ln.offsetWidth;
        ln.classList.add("flash");
      }
      return;
    }
    const chip = refAnchor(els[end.from], end.ref);
    if (chip) {
      chip.classList.remove("flash");
      void chip.offsetWidth;
      chip.classList.add("flash");
    }
  };

  document.addEventListener(
    "pointerdown",
    e => {
      if (isOpen() && e.target instanceof Node && !menu.contains(e.target)) close();
    },
    { capture: true, signal: ac.signal },
  );

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    close();
    menu.onclick = null;
    ac.abort();
  };

  return { isOpen, close, open, openFromElement, endView, flash, dispose };
}
