import { bootEmbeddedReview } from "./embedded-review.js";
// Frontend entry point bundled by esbuild into a single offline IIFE.
// Exposes the reusable mountCanvas API, CanvasStatePort adapters, pure helpers, and auto-boots
// single-page template.html when DATA is embedded.
import { seed, type CanvasSnapshot, type Catalog, type Command, type Pin, type Placement, type Pos, type Result, type StoreState } from "../state/dist/commands.js";
import { createArrowMenu } from "./arrows.js";
import { createMessagePortStatePort, createProjectBridge, createSplitBridge } from "./bridge.js";
import { createCamera } from "./camera.js";
import { mountCanvas, type CanvasInstance, type CanvasMountInputs, type FocusOptions, type FocusTarget, type ViewStorage } from "./canvas.js";
import { createGestures } from "./gestures.js";
import { bootCanvas } from "./legacy-boot.js";
import { bootStandaloneSplit } from "./standalone-split.js";
import { collectionChangeKind, createTiling, leavesOf, loadTiling, saveTiling, setPaneView } from "./pure/tiling.js";
import { backRecordCollection, blockReturnCollection, loadReading, readingStorageKey, recall, remember, restorePlace, takeReadingRecord } from "./pure/pane-history.js";
import { materialPayload } from "./pure/material-payload.js";
import { mountMaterial } from "./pure/material-view.js";
import { sourceKey } from "../state/dist/sequence.js";
import { buildLinkIndex, linksOf, resolveLink } from "../state/dist/links.js";
import { mountArticle } from "./article.js";
import { TILE_GAP, mountTilingHost } from "./tiling-host.js";
import { createMeasurer, relTop } from "./measure.js";
import {
  FIT_MAX_SCALE,
  FREE_GAP,
  MAX_ZOOM,
  MIN_ZOOM,
  VIEW_FOR_MAX_SCALE,
  boundsOf,
  clampPopupPos,
  fitToBounds,
  meets,
  overlaps as pureOverlaps,
  pointToRectDistance,
  rectOf as pureRectOf,
  toLocalPoint,
  toWorld as pureToWorld,
  union,
  viewCentre as pureViewCentre,
  zoomAt as pureZoomAt,
  type Rect,
  type Size,
  type View,
} from "./pure/geometry.js";
import { escHtml, highlight, parseTargets, tokensMd, tokensPy } from "./pure/highlight.js";
import { buildLegacyImportPayload, opId, pinId } from "./pure/ids.js";
import { paneViewKey, projectKey, storageKeys } from "./pure/keys.js";
import { arrangeLayout, autoLayout as pureAutoLayout, autoRules, copyPositions, packLane, placeFresh as purePlaceFresh } from "./pure/layout.js";
import { sanitizeSvgScope, scopeSvgIds } from "./pure/svg.js";
import {
  PortDisposedError,
  createLocalStore,
  createProjectLocalStore,
  type CanvasStatePort,
  type CommandOutcome,
  type LocalStore,
  type LocalStoreOptions,
} from "./store.js";
import { READABLE, chunksOf, formatTourHash, itemRect, parseTourHash, stepItems, stepParts as pureStepParts, stepView as pureStepView, tourNextLabel } from "./pure/tour.js";
import type { PageData } from "./pure/types.js";
import { buildWiresSvg, computeWire, endBounds, endLabel, endOf, renderWireSvg, targetY as pureTargetY } from "./pure/wires.js";
import {
  applyBlockPositions,
  blockLabel,
  createOverlapsWidget,
  initToolbar,
  mountBlocks,
  refreshMarks as domRefreshMarks,
  renderBlockPanel as domRenderBlockPanel,
  renderPinsDom,
  showNotice,
} from "./render-dom.js";

export function viewportFitArea(
  toolbarHeight: number,
  win: Pick<Window, "innerWidth" | "innerHeight">,
  pad = 28,
): Rect {
  const top = toolbarHeight + 56;
  return { x0: pad, y0: top, x1: win.innerWidth - pad, y1: win.innerHeight - pad };
}

export const frontendBridge = {
  mountCanvas,
  mountTilingHost,
  createTiling,
  setPaneView,
  collectionChangeKind,
  saveTiling,
  loadTiling,
  loadReading,
  readingStorageKey,
  takeReadingRecord,
  backRecordCollection,
  blockReturnCollection,
  remember,
  recall,
  restorePlace,
  materialPayload,
  mountMaterial,
  mountArticle,
  buildLinkIndex,
  linksOf,
  resolveLink,
  sourceKey,
  leavesOf,
  TILE_GAP,
  bootCanvas,
  seed,
  PortDisposedError,
  createLocalStore,
  createProjectLocalStore,
  createMessagePortStatePort,
  FREE_GAP,
  MIN_ZOOM,
  MAX_ZOOM,
  FIT_MAX_SCALE,
  VIEW_FOR_MAX_SCALE,
  READABLE,
  rectOf: pureRectOf,
  union,
  boundsOf,
  meets,
  overlaps: pureOverlaps,
  fitToBounds,
  zoomAt: pureZoomAt,
  toWorld: pureToWorld,
  toLocalPoint,
  clampPopupPos,
  viewCentre: pureViewCentre,
  pointToRectDistance,
  viewportFitArea,
  projectKey,
  paneViewKey,
  storageKeys,
  sanitizeSvgScope,
  scopeSvgIds,
  escHtml,
  tokensPy,
  tokensMd,
  highlight,
  parseTargets,
  targetY: pureTargetY,
  computeWire,
  renderWireSvg,
  buildWiresSvg,
  endOf,
  endLabel,
  endBounds,
  copyPositions,
  packLane,
  autoRules,
  arrangeLayout,
  autoLayout: pureAutoLayout,
  placeFresh: purePlaceFresh,
  relTop,
  createMeasurer,
  stepItems,
  itemRect,
  chunksOf,
  stepParts: pureStepParts,
  stepView: pureStepView,
  parseTourHash,
  formatTourHash,
  tourNextLabel,
  opId,
  pinId,
  buildLegacyImportPayload,
  initToolbar,
  mountBlocks,
  blockLabel,
  renderBlockPanel: domRenderBlockPanel,
  refreshMarks: domRefreshMarks,
  applyBlockPositions,
  renderPinsDom,
  showNotice,
  createOverlapsWidget,
  createCamera,
  createArrowMenu,
  createGestures,
  createSplitBridge,
  createProjectBridge,
};

declare const DATA: PageData | null | undefined;

declare global {
  interface Window {
    __canvasFrontend?: typeof frontendBridge;
  }
}

if (typeof window !== "undefined") {
  window.__canvasFrontend = frontendBridge;
}

if (typeof document !== "undefined" && typeof DATA !== "undefined" && DATA) {
  if (!DATA.project && window.origin === "null" && /^https?:$/.test(location.protocol)) {
    bootEmbeddedReview(DATA);
  } else if (!DATA.project && new URLSearchParams(location.search).get("split") === "1" &&
      !new URLSearchParams(location.hash.slice(1)).has("pane")) {
    bootStandaloneSplit(DATA.review.storageKey);
  } else {
    bootCanvas(DATA);
  }
}

export {
  PortDisposedError,
  bootCanvas,
  createLocalStore,
  createMessagePortStatePort,
  createProjectLocalStore,
  mountCanvas,
  seed,
};
export type {
  CanvasInstance,
  CanvasMountInputs,
  CanvasSnapshot,
  CanvasStatePort,
  Catalog,
  Command,
  CommandOutcome,
  FocusOptions,
  FocusTarget,
  LocalStore,
  LocalStoreOptions,
  Pin,
  Placement,
  Pos,
  Rect,
  Result,
  Size,
  StoreState,
  View,
  ViewStorage,
};
