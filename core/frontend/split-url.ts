import { MAX_ZOOM, viewCentre, type View, type Size } from "./pure/geometry.js";

// A centre in world coordinates survives the change from full width to a
// user-sized pane. Fragments stay local, even on a hosted static review.
export function splitUrl(href: string, view: View, viewport: Size): string {
  const url = new URL(standaloneUrl(href, "split"));
  const hash = new URLSearchParams(url.hash.slice(1));
  const centre = viewCentre(view, viewport);
  hash.set("camera", [centre.x, centre.y, view.s].join(","));
  url.hash = hash.toString();
  return url.href;
}

export function initialSplitView(hash: URLSearchParams, viewport: Size): View | undefined {
  if (hash.get("pane") !== "a") return;
  const parts = hash.get("camera")?.split(",");
  if (!parts || parts.length !== 3 || parts.some(v => !v.trim())) return;
  const [cx, cy, s] = parts.map(Number);
  if (cx === undefined || cy === undefined || s === undefined || !(s > 0 && s <= MAX_ZOOM)) return;
  const x = viewport.w / 2 - cx * s, y = viewport.h / 2 - cy * s;
  if (Number.isFinite(x) && Number.isFinite(y)) return {x, y, s};
  return undefined;
}

// The standalone document can be opened as a split host or as either of its panes.
// Each pane loads the same file with a pane hash and without the split query.
export function standaloneUrl(href: string, mode: "split" | "single" | "a" | "b"): string {
  const url = new URL(href);
  const theme = new URLSearchParams(url.hash.slice(1)).get("theme");
  const hash = new URLSearchParams();
  if (mode === "split") url.searchParams.set("split", "1");
  else url.searchParams.delete("split");
  if (mode === "a" || mode === "b") hash.set("pane", mode);
  const camera = new URLSearchParams(url.hash.slice(1)).get("camera");
  if (mode === "a" && camera) hash.set("camera", camera);
  if (theme === "dark" || theme === "light") hash.set("theme", theme);
  url.hash = hash.toString();
  return url.href;
}
