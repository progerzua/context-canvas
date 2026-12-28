import { initialSplitView } from "./split-url.js";
// Isolated single-page legacy bootstrap and CDP window.* compatibility facade.
// Keeps core/template.html, core/projects.html, split.html, look.mjs, and all existing CDP scripts
// working unchanged without leaking window globals or location.hash assumptions into mountCanvas().
import type { Command } from "../state/dist/commands.js";
import {
  createMessagePortStatePort,
  createSplitBridge,
  loadJson,
  saveJson,
  type SplitBridge,
} from "./bridge.js";
import { mountCanvas, type CanvasInstance, type CanvasMountInputs, type LegacyFacadeHandles } from "./canvas.js";
import { relTop } from "./measure.js";
import { FREE_GAP, meets, type View } from "./pure/geometry.js";
import { storageKeys } from "./pure/keys.js";
import { createProjectLocalStore, type CanvasStatePort } from "./store.js";
import { formatTourHash, parseTourHash } from "./pure/tour.js";
import type { PageData } from "./pure/types.js";

declare global {
  interface Window {
    __settled?: boolean;
    __holdView?: boolean;
  }
}

export function bootCanvas(DATA: PageData): CanvasInstance {
  const hash = new URLSearchParams(location.hash.slice(1));
  const WS = hash.get("ws");
  const CANVAS = hash.get("canvas");
  const inWorkspace = Boolean(WS && CANVAS);
  const rawTheme = hash.get("theme");
  const theme = rawTheme === "dark" || rawTheme === "light" ? rawTheme : undefined;

  const PROJECT = Boolean(DATA.project);
  const KEYS = storageKeys(DATA.review.storageKey, PROJECT, WS, CANVAS);

  let port: CanvasStatePort | undefined;
  let ownsPort = false;
  let legacyImportKeys: { layout: string; pins: string; imported: string } | undefined;

  if (PROJECT) {
    const toStore = window.parent !== window && inWorkspace && Boolean(CANVAS);
    if (toStore && CANVAS) {
      port = createMessagePortStatePort({ canvasKey: CANVAS });
      ownsPort = true;
      legacyImportKeys = { layout: KEYS.layout, pins: KEYS.pins, imported: KEYS.imported };
    } else if (DATA.project) {
      // Project canvas page opened on its own (no start page): backed by real core/state LocalStore.
      const c = DATA.project.canvases.find(x => x.id === CANVAS) || DATA.project.canvases[0];
      if (c) {
        const localStore = createProjectLocalStore(
          DATA.project,
          DATA.blocks.map(b => b.id),
        );
        port = localStore.forCanvas(DATA.project.id, c.id);
        ownsPort = true;
      }
    }
  }

  let instanceRef: CanvasInstance | null = null;
  let splitBridge: SplitBridge | undefined;
  if (!PROJECT) {
    splitBridge = createSplitBridge({
      currentView: () => instanceRef?.getView(),
      inWorkspace,
      onGoTo: end => {
        instanceRef?.focus(end, { remember: true, flash: true });
      },
    });
  }

  const initialFocus = (hash.get("focus") || "").split(",").filter(Boolean);
  const initialTour = parseTourHash(location.hash);

  const attachLegacyFacade = (h: LegacyFacadeHandles): void => {
    const g = window as unknown as Record<string, unknown>;
    const pb = h.projectBridge;
    Object.assign(g, {
      CANVAS,
      KEY: KEYS.key,
      KEY_LAYOUT: KEYS.layout,
      KEY_PINS: KEYS.pins,
      KEY_TOURED: KEYS.toured,
      blocks: h.blocks,
      byId: h.byId,
      els: h.els,
      placed: h.placed,
      live: h.live,
      targets: h.targets,
      pos: h.pos,
      W: h.W,
      H: h.H,
      FREE_GAP,
      rectOf: h.rectOf,
      meets,
      overlaps: h.overlaps,
      relTop,
      lineBox: h.lineBox,
      targetY: h.targetY,
      ovBtn: h.ovBtn,
      vp: h.vp,
      view: h.view,
      trail: h.trail,
      applyView: h.applyView,
      applyPositions: h.applyPositions,
      savePositions: h.savePositions,
      updateOverlaps: h.updateOverlaps,
      stopTourAnim: h.stopTourAnim,
      pinText: h.pinText,
      addPin: h.addPin,
      menuOpen: h.menuOpen,
      goBack: h.goBack,
      otherPane: h.otherPane,
      toggleSplit: h.toggleSplit,
      renderBlockPanel: h.renderBlockPanel,
      pending: pb ? pb.pending : new Map(),
      portQueue: pb ? pb.portQueue : [],
      manualOf: (id: string) => (pb ? pb.manualOf(id) : null),
    });
    Object.defineProperties(g, {
      AUTO: { get: h.getAuto, configurable: true },
      mode: { get: h.getMode, configurable: true },
      drag: { get: h.getDrag, configurable: true },
      pins: { get: h.getPins, configurable: true },
      confirmed: { get: () => (pb ? pb.getConfirmed() : null), configurable: true },
      storePort: { get: () => (pb ? pb.getStorePort() : null), configurable: true },
      fit: {
        get: h.getFit,
        set: h.setFit,
        configurable: true,
      },
      sendCommand: {
        get: () => (pb ? pb.getSendCommand() : () => {}),
        set: (fn: (cmd: Command, tries?: number) => void) => {
          if (pb) pb.setSendCommand(fn);
        },
        configurable: true,
      },
    });
  };

  const initialView = splitBridge?.inPane
    ? initialSplitView(hash, { w: innerWidth, h: innerHeight }) : undefined;
  const mountInputs: CanvasMountInputs = {
    ...(initialView ? { initialView } : {}),
    data: DATA,
    paneId: CANVAS || DATA.review.id,
    legacyDom: true,
    initialFocus,
    ...(port ? { port, ownsPort } : {}),
    ...(legacyImportKeys ? { legacyImportKeys } : {}),
    ...(theme ? { theme } : {}),
    ...(KEYS.view
      ? {
          viewStorage: {
            load: () => loadJson<View>(KEYS.view!),
            save: v => {
              saveJson(KEYS.view!, v);
            },
          },
        }
      : {}),
    blockDragLock: !inWorkspace,
    standalone: {
      keys: KEYS,
      inWorkspace,
      ...(splitBridge ? { splitBridge } : {}),
      initialTour,
      updateDocumentTitle: true,
      hideStartHint: hash.get("pane") === "b",
      onTourHashChange: (tourId, stepIndex) => {
        try {
          history.replaceState(null, "", formatTourHash(location.hash, tourId, stepIndex));
        } catch {}
      },
      holdInitialView: () => Boolean(window.__holdView),
    },
    onLegacyHandles: attachLegacyFacade,
  };

  const instance = mountCanvas(document.body, mountInputs);
  instanceRef = instance;

  instance.ready.then(() => {
    window.__settled = true;
  });

  return instance;
}
