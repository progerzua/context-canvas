// A stand-in for the material component (pure/material.ts) until the real one is ready: the article's tests and
// demo mount this. It shows the lines as plain text, a placeholder while loading, and the reason when unavailable.
// Not the real component: no highlighting, no copy rules, no HTML isolation (HTML is shown as text).
import type { MaterialHandle, MaterialMode, MaterialNavigate, MaterialPayload, MountMaterial } from "./pure/material.js";
import type { BlockAddress } from "../state/dist/reading.js";

export const mountMaterialStub: MountMaterial = (container, address, payload, mode, onNavigate) => {
  const host = container as unknown as HTMLElement;
  const el = document.createElement("div");
  el.className = "material-stub";
  host.append(el);
  let gone = false;
  const show = (_a: BlockAddress, p: MaterialPayload, _m: MaterialMode, _n: MaterialNavigate) => {
    if (gone) return;
    el.dataset.status = p.status;
    if (p.status === "loading") { el.textContent = "…"; el.style.minHeight = "3em"; return; }
    el.style.minHeight = "";
    if (p.status === "unavailable") { el.textContent = `${p.reason}: ${p.message}`; return; }
    if (p.kind === "html") { el.textContent = p.title ?? ""; return; }
    const pre = document.createElement("pre");
    pre.textContent = p.segments.flatMap(s => s.lines.map(l => `${String(l.n).padStart(4)}  ${l.text}`)).join("\n");
    el.replaceChildren(pre);
  };
  show(address, payload, mode, onNavigate);
  const handle: MaterialHandle = {
    update: show,
    dispose() { if (gone) return; gone = true; el.remove(); },
  };
  return handle;
};
