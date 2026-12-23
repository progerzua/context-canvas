import { english } from "./static-ui.js";
import { loadJson, saveJson } from "./bridge.js";
import { standaloneUrl } from "./split-url.js";

export function bootStandaloneSplit(storageKey: string): void {
  const theme = new URLSearchParams(location.hash.slice(1)).get("theme");
  if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
  document.title += " · split";
  document.body.className = "standalone-split";
  document.body.innerHTML = `<div id="wrap">
    <iframe id="pa" title="${english ? "Left pane" : "Ліва панель"}"></iframe>
    <div id="divider" role="separator" aria-orientation="vertical" aria-label="${english ? "Pane divider" : "Межа між панелями"}" tabindex="0"></div>
    <iframe id="pb" title="${english ? "Right pane" : "Права панель"}"></iframe>
  </div>
  <div id="shield"></div>`;

  const a = document.querySelector<HTMLIFrameElement>("#pa")!;
  const b = document.querySelector<HTMLIFrameElement>("#pb")!;
  const divider = document.getElementById("divider")!;
  const shield = document.getElementById("shield")!;
  const key = `${storageKey}:split:v1`;
  const saved = loadJson<number>(key);
  let ratio = typeof saved === "number" && saved > 0.1 && saved < 0.9 ? saved : 0.5;

  function layout(): void {
    const width = Math.max(0, innerWidth - divider.offsetWidth);
    const leftWidth = Math.round(width * ratio);
    a.style.width = `${leftWidth}px`;
    b.style.width = `${width - leftWidth}px`;
  }
  function setRatio(value: number): void {
    ratio = Math.min(0.85, Math.max(0.15, value));
    layout();
    saveJson(key, ratio);
  }
  layout();
  addEventListener("resize", layout);
  // A shield captures drag events even when the pointer crosses the iframes.
  divider.addEventListener("pointerdown", e => {
    shield.classList.add("on");
    divider.classList.add("drag");
    shield.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  shield.addEventListener("pointermove", e => setRatio(e.clientX / innerWidth));
  const endDrag = (): void => {
    shield.classList.remove("on");
    divider.classList.remove("drag");
  };
  shield.addEventListener("pointerup", endDrag);
  shield.addEventListener("pointercancel", endDrag);
  divider.addEventListener("keydown", e => {
    if (e.key === "ArrowLeft") setRatio(ratio - 0.05);
    if (e.key === "ArrowRight") setRatio(ratio + 0.05);
  });

  // Only messages from the two child panes may drive the split host.
  addEventListener("message", e => {
    const from = e.source === a.contentWindow ? a : e.source === b.contentWindow ? b : null;
    if (!from) return;
    const other = from === a ? b : a;
    const m = e.data || {};
    if (m.type === "canvas-ready") from.contentWindow?.postMessage({ type: "canvas-split", other: true }, "*");
    if (m.type === "canvas-goto") {
      other.contentWindow?.postMessage({ type: "canvas-goto", end: m.end }, "*");
      other.focus();
    }
    if (m.type === "canvas-single") location.href = standaloneUrl(location.href, "single");
  });
  a.src = standaloneUrl(location.href, "a");
  b.src = standaloneUrl(location.href, "b");
}
