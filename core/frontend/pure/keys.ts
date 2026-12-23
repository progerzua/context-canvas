// Pure browser storage key derivation.
// Keeps legacy standalone review keys (e.g. legacy-demo-canvas:layout:v1) intact while giving workspace
// views and project canvases their own per-canvas keys.

export interface StorageKeys {
  key: string;
  layout: string;
  pins: string;
  toured: string;
  view: string | null;
  imported: string;
}

/** Project canvas prefix when opened inside a workspace/projects shell, or null for standalone reviews. */
export function projectKey(hasProject: boolean, ws: string | null, canvas: string | null): string | null {
  return hasProject && ws && canvas ? `${ws}:canvas:${canvas}` : null;
}

/**
 * Local view (camera) storage key.
 * Preserves legacy single-pane `${ws}:view:${canvas}:v1` when `paneId` is omitted,
 * and distinguishes paneId from canvasId when multiple panes show the same canvas.
 */
export function paneViewKey(ws: string, canvas: string, paneId?: string | null): string {
  return paneId ? `${ws}:view:${canvas}:pane:${paneId}:v1` : `${ws}:view:${canvas}:v1`;
}

export function storageKeys(
  reviewStorageKey: string,
  hasProject: boolean,
  ws: string | null,
  canvas: string | null,
  paneId?: string | null,
): StorageKeys {
  const inWorkspace = Boolean(ws && canvas);
  const key = projectKey(hasProject, ws, canvas) || reviewStorageKey;
  return {
    key,
    layout: `${key}:layout:v1`,
    pins: `${key}:pins:v1`,
    toured: `${key}:toured:v1`,
    view: inWorkspace && ws && canvas ? paneViewKey(ws, canvas, paneId) : null,
    imported: `${key}:imported:v1`,
  };
}
