// Opaque HTTP documents cannot persist browser state or load the usual two
// child frames under frame-src 'none'. Share one in-memory store instead.
import { mountCanvas, type CanvasInstance } from "./canvas.js";
import { createProjectLocalStore } from "./store.js";
import { storageKeys } from "./pure/keys.js";
import { formatTourHash, parseTourHash } from "./pure/tour.js";
import type { PageData } from "./pure/types.js";

export function bootEmbeddedReview(data: PageData): void {
  const english = document.documentElement.lang === "en";
  const blocks = data.blocks.map(b => b.id);
  const store = createProjectLocalStore({
    id: "embedded", title: data.review.title,
    canvases: [{ id: "review", title: data.review.title, placements: blocks.map(block => ({ block })) }],
  }, blocks);
  const body = document.body;
  body.className = "embedded-review";
  const first = document.createElement("section");
  const second = document.createElement("section");
  const divider = document.createElement("div");
  divider.tabIndex = 0;
  divider.setAttribute("role", "separator");
  divider.setAttribute("aria-orientation", "vertical");
  divider.setAttribute("aria-label", english ? "Resize panes" : "Розмір панелей");
  body.replaceChildren(first, divider, second);
  let left: CanvasInstance;
  let right: CanvasInstance | undefined;
  let ratio = 50;
  const resize = (n: number) => {
    ratio = Math.max(15, Math.min(85, n));
    divider.setAttribute("aria-valuenow", String(Math.round(ratio)));
    first.style.flexBasis = right ? `calc(${ratio}% - 5px)` : "100%";
  };
  divider.onpointerdown = e => { divider.setPointerCapture(e.pointerId); e.preventDefault(); };
  divider.onpointermove = e => {
    if (divider.hasPointerCapture(e.pointerId)) resize(100 * e.clientX / body.clientWidth);
  };
  divider.onkeydown = e => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      resize(ratio + (e.key === "ArrowLeft" ? -5 : 5));
    }
  };
  function layout() {
    second.hidden = divider.hidden = !right;
    resize(ratio);
    for (const el of right ? [first, second] : [first]) {
      const button = el.querySelector<HTMLButtonElement>('[data-role="split"]')!;
      button.hidden = false;
      button.textContent = right ? (english ? "Single pane" : "Одна панель") : "Split";
      button.title = button.textContent;
    }
  }
  function toggle() {
    if (right) {
      right.dispose();
      right = undefined;
      first.focus({ preventScroll: true });
    } else {
      second.hidden = divider.hidden = false;
      first.style.flexBasis = `calc(${ratio}% - 5px)`;
      right = mount(second);
    }
    layout();
  }
  function mount(root: HTMLElement): CanvasInstance {
    const other = () => root === first ? right : left;
    const instance = mountCanvas(root, {
      data, paneId: root === first ? "primary" : "secondary",
      port: store.forCanvas("embedded", "review"), ownsPort: true,
      blockDragLock: true,
      standalone: {
        keys: storageKeys(data.review.storageKey, false, null, null),
        hideStartHint: true,
        splitBridge: {
          inPane: false, toggleSplit: toggle, dispose() {},
          otherPane: () => other() ? end => {
            other()?.focus(end, { remember: true, flash: true });
            other()?.root.focus({ preventScroll: true });
          } : null,
        },
        keepCentreOnResize: root === first,
        followTourHash: root === first,
        initialTour: root === first ? parseTourHash(location.hash) : null,
        onTourHashChange: (id, step) => {
          if (root !== first) return;
          const hash = formatTourHash(location.hash, id, step);
          try { history.replaceState(null, "", hash); }
          catch { if (location.hash !== hash) location.hash = hash; }
        },
      },
    });
    return instance;
  }
  // Show a selectable destination rather than opening a tab or navigating
  // the embedded review away from its sandbox.
  const url = document.createElement("input");
  url.readOnly = true;
  url.hidden = true;
  url.setAttribute("aria-label", english ? "Link URL" : "Адреса посилання");
  body.append(url);
  body.addEventListener("click", e => {
    const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (!link) { if (e.target !== url) url.hidden = true; return; }
    e.preventDefault();
    url.value = link.getAttribute("href") || "";
    url.hidden = false;
    url.focus();
    url.select();
  }, true);
  url.onkeydown = e => {
    if (e.key === "Escape") { url.hidden = true; first.focus(); }
  };
  second.hidden = divider.hidden = true;
  resize(50);
  left = mount(first);
  layout();
  if (new URLSearchParams(location.search).get("split") === "1") toggle();
  left.ready.then(() => { window.__settled = true; });
}
