// Isolated persistence & messaging bridge:
// - localStorage helpers (standalone review layout/pins & per-canvas/pane local view);
// - standalone split pane relay (with strict e.source === window.parent check and dispose());
// - MessagePortStatePort (§9 per-load MessagePort transport for core/projects.html);
// - ProjectBridge operating strictly over CanvasStatePort (works with LocalStore, MessagePort, or 1.4 server).
import { english } from "./static-ui.js";
import {
  canvasKey as makeCanvasKey,
  newer,
  own,
  type CanvasSnapshot,
  type Command,
  type Pin,
  type Pos,
  type Result,
} from "../state/dist/commands.js";
import { buildLegacyImportPayload, opId, pinId } from "./pure/ids.js";
import { PortDisposedError, type CanvasStatePort, type CommandOutcome } from "./pure/store.js";
import { splitUrl, standaloneUrl } from "./split-url.js";
import type { ArrowEnd, BlockData, View } from "./pure/types.js";

export function loadJson<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

export function saveJson(key: string, v: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
}

export function dropKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {}
}

// ---------- standalone split pane relay ----------

export interface SplitBridge {
  readonly inPane: boolean;
  otherPane(): ((end: ArrowEnd) => void) | null;
  toggleSplit(): void;
  dispose(): void;
}

export function createSplitBridge(opts: {
  currentView?: () => View | undefined;
  inWorkspace: boolean;
  onGoTo: (end: ArrowEnd) => void;
}): SplitBridge {
  const inPane = window.parent !== window && !opts.inWorkspace;
  let paneOther = false;
  const ac = new AbortController();

  window.addEventListener(
    "message",
    e => {
      if (!inPane || e.source !== window.parent) return; // only our parent drives a pane
      const m = (e.data || {}) as { type?: string; other?: boolean; end?: ArrowEnd };
      if (m.type === "canvas-split") paneOther = Boolean(m.other);
      if (m.type === "canvas-goto" && m.end) opts.onGoTo(m.end);
    },
    { signal: ac.signal },
  );

  if (inPane) window.parent.postMessage({ type: "canvas-ready" }, "*");

  return {
    inPane,
    otherPane: () =>
      inPane && paneOther ? (end: ArrowEnd) => window.parent.postMessage({ type: "canvas-goto", end }, "*") : null,
    toggleSplit: () => {
      if (inPane) window.parent.postMessage({ type: "canvas-single" }, "*");
      else {
        const view = opts.currentView?.();
        location.href = view
          ? splitUrl(location.href, view, { w: innerWidth, h: innerHeight })
          : standaloneUrl(location.href, "split");
      }
    },
    dispose: () => {
      ac.abort();
    },
  };
}

// ---------- MessagePort transport implementing CanvasStatePort (§9) ----------

export interface PendingEntry {
  cmd: Command;
  tries: number;
  timer: number;
}

export type SendCommandFn = (cmd: Command, tries?: number) => void;

export interface MessagePortStatePort extends CanvasStatePort {
  readonly kind: "message-port";
  readonly pending: Map<string, PendingEntry>;
  readonly portQueue: unknown[];
  getStorePort(): MessagePort | null;
  getSendCommand(): SendCommandFn;
  setSendCommand(fn: SendCommandFn): void;
  onPendingChange(fn: (cmd: Command, active: boolean) => void): () => void;
  onCommandOutcome(fn: (cmd: Command | undefined, outcome: CommandOutcome) => void): () => void;
}

function isSnap(v: unknown): v is CanvasSnapshot {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    Number.isInteger(o.rev) &&
    Boolean(o.placements) &&
    typeof o.placements === "object" &&
    !Array.isArray(o.placements)
  );
}

function normalizeSnap(raw: CanvasSnapshot): CanvasSnapshot {
  return {
    rev: raw.rev,
    placements: raw.placements,
    pins: Array.isArray(raw.pins) ? raw.pins : [],
    imported: Boolean(raw.imported),
    // A store that predates tours sends none: the snapshot always carries a list.
    tours: Array.isArray(raw.tours) ? raw.tours : [],
  };
}

function matchesCanvasPort(cmd: Command, projectId: string, canvasId: string): boolean {
  return (
    "project" in cmd &&
    "canvas" in cmd &&
    typeof cmd.project === "string" &&
    typeof cmd.canvas === "string" &&
    makeCanvasKey(cmd.project, cmd.canvas) === makeCanvasKey(projectId, canvasId)
  );
}

export function createMessagePortStatePort(opts: { canvasKey: string }): MessagePortStatePort {
  const { canvasKey } = opts;
  const [projectId = "", canvasId = ""] = canvasKey.split("~");
  const ac = new AbortController();

  let storePort: MessagePort | null = null;
  const portQueue: unknown[] = [];
  let latestSnap: CanvasSnapshot | null = null;
  const pending = new Map<string, PendingEntry>();
  const resolvers = new Map<string, { resolve: (outcome: CommandOutcome) => void; reject: (err: PortDisposedError) => void }[]>();
  const listeners = new Set<(snap: CanvasSnapshot) => void>();
  const pendingHooks = new Set<(cmd: Command, active: boolean) => void>();
  const outcomeHooks = new Set<(cmd: Command | undefined, outcome: CommandOutcome) => void>();
  let disposed = false;

  let readyResolve!: (snap: CanvasSnapshot | null) => void;
  let readyDone = false;
  const ready = new Promise<CanvasSnapshot | null>(r => {
    readyResolve = r;
  });

  const markReady = (snap: CanvasSnapshot | null): void => {
    if (readyDone) return;
    readyDone = true;
    readyResolve(snap);
  };

  const toStoreMsg = (msg: unknown): void => {
    if (storePort) storePort.postMessage(msg);
    else portQueue.push(msg);
  };

  const baseSendCommand: SendCommandFn = (cmd: Command, tries = 0): void => {
    if (disposed) return;
    const prev = pending.get(cmd.id);
    if (prev) clearTimeout(prev.timer);
    // No answer in time: resend the exact same command with the same id (store applies at most once).
    const timer = tries < 6 ? window.setTimeout(() => dispatch(cmd, tries + 1), 1500) : 0;
    pending.set(cmd.id, { cmd, tries, timer });
    for (const h of [...pendingHooks]) h(cmd, true);
    toStoreMsg({ type: "canvas-cmd", canvas: canvasKey, cmd });
  };

  // Hookable so browser tests (cdp_move.mjs, cdp_pins_reset.mjs) can observe/inject via window.sendCommand.
  let sendCommandImpl: SendCommandFn = baseSendCommand;
  const dispatch: SendCommandFn = (cmd, tries = 0) => sendCommandImpl(cmd, tries);

  const acceptSnap = (rawSnap: CanvasSnapshot): CanvasSnapshot | null => {
    const snap = normalizeSnap(rawSnap);
    if (!newer(latestSnap, snap)) return null;
    if (latestSnap && snap.rev === latestSnap.rev) return null;
    latestSnap = snap;
    markReady(latestSnap);
    return snap;
  };

  const fromStore = (m: Record<string, unknown>): void => {
    if (disposed || m.canvas !== canvasKey) return; // an answer for another canvas: not ours
    if (m.type === "canvas-state" && isSnap(m.snapshot)) {
      const advanced = acceptSnap(m.snapshot);
      if (advanced) {
        for (const fn of [...listeners]) fn(advanced);
      }
      return;
    }
    if (m.type === "canvas-result" && m.result && typeof (m.result as { id?: unknown }).id === "string") {
      const res = m.result as Result;
      const entry = pending.get(res.id);
      if (entry) {
        clearTimeout(entry.timer);
        pending.delete(res.id);
        for (const h of [...pendingHooks]) h(entry.cmd, false);
      }
      const snap = isSnap(m.snapshot) ? normalizeSnap(m.snapshot) : null;
      const advanced = snap ? acceptSnap(snap) : null;
      const outcome: CommandOutcome = { result: res, snapshot: snap };
      const waiters = resolvers.get(res.id);
      if (waiters) {
        resolvers.delete(res.id);
        for (const w of waiters) w.resolve(outcome);
      }
      if (advanced) {
        for (const fn of [...listeners]) fn(advanced);
      }
      for (const h of [...outcomeHooks]) h(entry?.cmd, outcome);
    }
  };

  // §9 handshake: page says hello over window.parent; store answers with a MessagePort for this load and canvas.
  window.addEventListener(
    "message",
    e => {
      if (disposed || e.source !== window.parent || window.parent === window) return; // only the start page
      const m = (e.data || {}) as { type?: string; canvas?: string };
      if (m.type !== "canvas-port" || m.canvas !== canvasKey || storePort || !e.ports || !e.ports[0]) return;
      storePort = e.ports[0];
      storePort.onmessage = ev => fromStore((ev.data || {}) as Record<string, unknown>);
      for (const q of portQueue.splice(0)) storePort.postMessage(q);
    },
    { signal: ac.signal },
  );

  if (window.parent !== window) {
    window.parent.postMessage({ type: "canvas-hello", canvas: canvasKey }, "*");
  } else {
    markReady(null);
  }

  return {
    kind: "message-port",
    projectId,
    canvasId,
    pending,
    portQueue,
    ready,
    getSnapshot: () => latestSnap,
    getStorePort: () => storePort,
    getSendCommand: () => sendCommandImpl,
    setSendCommand: fn => {
      sendCommandImpl = fn;
    },
    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onPendingChange(fn) {
      if (disposed) return () => {};
      pendingHooks.add(fn);
      return () => {
        pendingHooks.delete(fn);
      };
    },
    onCommandOutcome(fn) {
      if (disposed) return () => {};
      outcomeHooks.add(fn);
      return () => {
        outcomeHooks.delete(fn);
      };
    },
    send(cmd) {
      if (disposed) return Promise.reject(new PortDisposedError(cmd.id));
      if (!matchesCanvasPort(cmd, projectId, canvasId)) {
        return Promise.resolve({
          result: {
            ok: false,
            kind: cmd.kind,
            id: cmd.id,
            reason: "bad-command",
            message: "a canvas port only accepts commands for its own project and canvas",
          },
          snapshot: latestSnap,
        });
      }
      return new Promise<CommandOutcome>((resolve, reject) => {
        let list = resolvers.get(cmd.id);
        if (!list) {
          list = [];
          resolvers.set(cmd.id, list);
        }
        list.push({ resolve, reject });
        dispatch(cmd, 0);
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of pending.values()) clearTimeout(entry.timer);
      pending.clear();
      // Settle every awaiting send() explicitly with PortDisposedError instead of leaving promises pending forever.
      // Does NOT cancel commands already sent to the store.
      for (const [cmdId, waiters] of [...resolvers.entries()]) {
        resolvers.delete(cmdId);
        for (const w of waiters) w.reject(new PortDisposedError(cmdId));
      }
      listeners.clear();
      pendingHooks.clear();
      outcomeHooks.clear();
      if (storePort) {
        storePort.onmessage = null;
        storePort.close();
        storePort = null;
      }
      ac.abort();
      markReady(latestSnap);
    },
  };
}

function isMessagePortStatePort(port: CanvasStatePort): port is MessagePortStatePort {
  return (port as Partial<MessagePortStatePort>).kind === "message-port";
}

// ---------- ProjectBridge: view-side adapter over CanvasStatePort ----------

export interface LegacyImportKeys {
  layout: string;
  pins: string;
  imported: string;
}

export interface ProjectBridgeOptions {
  port: CanvasStatePort;
  /** When true, bridge.dispose() also closes port. Shared ports leave this false so their owner closes them. */
  ownsPort?: boolean;
  /** Optional one-time legacy localStorage migration keys (old single-page projects.html only). */
  legacyImportKeys?: LegacyImportKeys;
  blocksById: Readonly<Record<string, BlockData>>;
  els: Readonly<Record<string, HTMLElement>>;
  placed: Set<string>;
  getPos: (id: string) => Pos | undefined;
  isLive: (id: string) => boolean;
  getViewCentre: () => Pos;
  /** Fired for every confirmed snapshot (never receives another pane's Result). */
  onSnapshotApplied: (snap: CanvasSnapshot, firstTime: boolean) => void;
  /** Fired ONLY for the initiator pane when its own command succeeds (e.g. reset -> fit). */
  onCommandConfirmed?: (result: Result) => void;
  onRollback: () => void;
  onNotice: (text: string, retryCmd?: Command) => void;
}

export interface ProjectBridge {
  readonly port: CanvasStatePort;
  readonly pending: Map<string, PendingEntry>;
  readonly portQueue: unknown[];
  readonly preferred: Record<string, Pos>;
  readonly stateReady: Promise<void>;
  connect(): void;
  getStorePort(): MessagePort | null;
  getConfirmed(): CanvasSnapshot | null;
  getPins(): Pin[];
  manualOf(id: string): Pos | null;
  manualPositions(): Record<string, Pos>;
  getDragExpect(id: string): Pos | null;
  getPinNoteExpect(pinId: string): string | null;
  getSendCommand(): SendCommandFn;
  setSendCommand(fn: SendCommandFn): void;
  proposeMove(block: string, to: Pos | null, expect?: Pos | null): void;
  proposePlace(block: string, to?: Pos | null): void;
  proposeUnplace(block: string): void;
  proposeReset(): void;
  proposePinAdd(p: Pos, note?: string): void;
  proposePinNote(pinId: string, note: string, expect?: string): void;
  proposePinRemove(pinId: string): void;
  proposePinsClear(): void;
  dispose(): void;
}

function blockOf(cmd: Command): string | null {
  return "block" in cmd && typeof cmd.block === "string" ? cmd.block : null;
}

function formatStaleNotice(cmd: Command): string {
  if (english) return "The canvas changed before this action could be applied. Check the current state and try again.";
  if (cmd.kind === "move") return `${cmd.block} тим часом перемістили; ваше переміщення не застосовано.`;
  if (cmd.kind === "reset") return "Канвас тим часом змінився; скидання розкладки не застосовано.";
  if (cmd.kind === "pin.note") return "Нотатку мітки тим часом змінили; вашу правку не застосовано.";
  if (cmd.kind === "pins.clear") return "Канвас тим часом змінився; очищення міток не застосовано.";
  return "Стан канваса тим часом змінився; дію не застосовано.";
}

export function createProjectBridge(opts: ProjectBridgeOptions): ProjectBridge {
  const {
    port,
    ownsPort = false,
    legacyImportKeys,
    blocksById,
    els,
    placed,
    getPos,
    isLive,
    getViewCentre,
    onSnapshotApplied,
    onCommandConfirmed,
    onRollback,
    onNotice,
  } = opts;

  const mpPort = isMessagePortStatePort(port) ? port : null;
  const projectId = port.projectId;
  const canvasId = port.canvasId;

  const localPending = new Map<string, PendingEntry>();
  const pending = mpPort ? mpPort.pending : localPending;
  const portQueue = mpPort ? mpPort.portQueue : [];

  let confirmed: CanvasSnapshot | null = null;
  const preferred: Record<string, Pos> = {};
  const placedNow = new Set<string>();
  let legacySent = false;
  let disposed = false;

  let stateResolve!: () => void;
  let stateResolved = false;
  const stateReady = new Promise<void>(r => {
    stateResolve = r;
  });
  const resolveReady = (): void => {
    if (stateResolved) return;
    stateResolved = true;
    stateResolve();
  };

  const manualOf = (id: string): Pos | null => {
    const p = confirmed ? own(confirmed.placements, id) : undefined;
    return p ? p.manual : null;
  };

  const manualPositions = (): Record<string, Pos> => {
    const out: Record<string, Pos> = {};
    if (!confirmed) return out;
    for (const [id, p] of Object.entries(confirmed.placements)) {
      if (p.manual) out[id] = { x: p.manual.x, y: p.manual.y };
    }
    return out;
  };

  const hasPendingForBlock = (block: string): boolean => {
    for (const entry of pending.values()) {
      if (blockOf(entry.cmd) === block) return true;
    }
    return false;
  };

  const updatePendingVisual = (cmd: Command, active: boolean): void => {
    if (disposed) return;
    const blk = blockOf(cmd);
    if (!blk || !els[blk]) return;
    if (active) els[blk].classList.add("pending");
    else if (!hasPendingForBlock(blk)) els[blk].classList.remove("pending");
  };

  const runLegacyImportOnce = (snap: CanvasSnapshot): void => {
    if (disposed || !legacyImportKeys || legacySent || snap.imported) return;
    legacySent = true;
    const oldPositionsDone = Boolean(loadJson<boolean>(legacyImportKeys.imported));
    const payload = buildLegacyImportPayload(loadJson(legacyImportKeys.layout), loadJson(legacyImportKeys.pins), {
      oldPositionsDone,
      validBlocks: new Set(Object.keys(blocksById)),
      hasManual: id => manualOf(id) !== null,
    });
    if (!payload) return;
    submit({
      kind: "import.legacy",
      id: opId(),
      project: projectId,
      canvas: canvasId,
      positions: payload.positions,
      pins: payload.pins,
    });
  };

  const applySnapshot = (rawSnap: CanvasSnapshot): boolean => {
    if (disposed) return false;
    const snap = normalizeSnap(rawSnap);
    // Monotonic rev guard: never roll back to an older rev and never re-apply the same confirmed rev.
    if (!newer(confirmed, snap)) return false;
    if (confirmed && snap.rev === confirmed.rev) return false;
    const firstTime = !confirmed;
    confirmed = snap;
    placed.clear();
    for (const id of Object.keys(snap.placements)) {
      if (blocksById[id]) placed.add(id);
    }
    onSnapshotApplied(snap, firstTime);

    // A newly placed block that had no remembered position got a free spot from placeFresh: lock it in.
    for (const id of [...placedNow]) {
      placedNow.delete(id);
      const p = getPos(id);
      if (isLive(id) && !manualOf(id) && p) {
        proposeMove(id, { x: Math.round(p.x), y: Math.round(p.y) }, null);
      }
    }
    if (firstTime) runLegacyImportOnce(snap);
    resolveReady();
    return true;
  };

  const handleOutcome = (cmd: Command | undefined, outcome: CommandOutcome): void => {
    if (disposed) return;
    const { result: res, snapshot: snap } = outcome;
    if (cmd?.kind === "import.legacy" && legacyImportKeys && (res.ok || res.reason === "already-imported")) {
      saveJson(legacyImportKeys.imported, true);
    }
    const changed = Boolean(snap && applySnapshot(snap));
    if (res.ok) {
      // Initiator-only confirmation (e.g. reset -> fit), fired once even when subscribe already applied this rev.
      if (cmd) onCommandConfirmed?.(res);
      return;
    }
    if (!changed) onRollback(); // put the UI back to what is confirmed
    if (cmd) {
      if (res.reason === "already-imported") return; // silent: another load/session already migrated
      if (res.reason === "stale") onNotice(formatStaleNotice(cmd));
      else if (res.reason === "storage") onNotice(`${english ? "Could not save" : "Не збережено"}: ${res.message}.`, cmd);
      else onNotice(`${english ? "Action failed" : "Не застосовано"}: ${res.message}.`);
    }
  };

  const genericSend: SendCommandFn = (cmd: Command, tries = 0): void => {
    if (disposed) return;
    localPending.set(cmd.id, { cmd, tries, timer: 0 });
    updatePendingVisual(cmd, true);
    port.send(cmd).then(
      outcome => {
        if (disposed) return;
        localPending.delete(cmd.id);
        updatePendingVisual(cmd, false);
        handleOutcome(cmd, outcome);
      },
      err => {
        localPending.delete(cmd.id);
        if (disposed) return;
        updatePendingVisual(cmd, false);
        if (err instanceof PortDisposedError) return;
        onNotice(`${english ? "Action failed" : "Не застосовано"}: ${err instanceof Error ? err.message : String(err)}.`);
      },
    );
  };

  let genericSendImpl: SendCommandFn = genericSend;

  const submit: SendCommandFn = (cmd, tries = 0) => {
    if (disposed) return;
    if (mpPort) {
      mpPort.getSendCommand()(cmd, tries);
      return;
    }
    genericSendImpl(cmd, tries);
  };

  const unsubs: (() => void)[] = [];
  let connected = false;

  const connect = (): void => {
    if (connected || disposed) return;
    connected = true;
    // Subscribe BEFORE reading getSnapshot() / ready so no change can slip between ready and subscribe.
    unsubs.push(
      port.subscribe(snap => {
        if (!disposed) applySnapshot(snap);
      }),
    );
    if (mpPort) {
      unsubs.push(mpPort.onPendingChange(updatePendingVisual));
      unsubs.push(mpPort.onCommandOutcome(handleOutcome));
    }
    const initialSnap = port.getSnapshot();
    if (initialSnap) applySnapshot(initialSnap);
    port.ready.then(snap => {
      if (disposed) return;
      if (snap) applySnapshot(snap);
      const latest = port.getSnapshot();
      if (latest) applySnapshot(latest);
      resolveReady();
    });
  };

  const getDragExpect = (id: string): Pos | null => {
    let waiting: Pos | null | undefined;
    for (const entry of pending.values()) {
      if (entry.cmd.kind === "move" && entry.cmd.block === id) waiting = entry.cmd.to;
    }
    return waiting !== undefined ? waiting : manualOf(id);
  };

  const getPinNoteExpect = (id: string): string | null => {
    let waiting: string | undefined;
    for (const entry of pending.values()) {
      if (entry.cmd.kind === "pin.note" && entry.cmd.pin === id) waiting = entry.cmd.note;
    }
    if (waiting !== undefined) return waiting;
    const found = confirmed?.pins.find(p => p.id === id);
    return found ? found.note : null;
  };

  const proposeMove = (block: string, to: Pos | null, expect: Pos | null = manualOf(block)): void => {
    const same = expect !== null && to !== null && expect.x === to.x && expect.y === to.y;
    if (same || (expect === null && to === null)) return;
    submit({
      kind: "move",
      id: opId(),
      project: projectId,
      canvas: canvasId,
      block,
      expect,
      to,
    });
  };

  const proposePlace = (block: string, to?: Pos | null): void => {
    if (!blocksById[block] || placed.has(block)) return;
    if (to === undefined) {
      // Omit `to` so a previously unplaced block returns to its remembered manual position in the store;
      // if it had none (brand new), `preferred` + `placeFresh` finds a free spot near the view centre.
      const c = getViewCentre();
      preferred[block] = { x: Math.round(c.x - (els[block]?.offsetWidth || 400) / 2), y: Math.round(c.y - 40) };
      placedNow.add(block);
    }
    const cmd: Command =
      to === undefined
        ? { kind: "place", id: opId(), project: projectId, canvas: canvasId, block }
        : { kind: "place", id: opId(), project: projectId, canvas: canvasId, block, to };
    submit(cmd);
  };

  const proposeUnplace = (block: string): void => {
    if (!placed.has(block)) return;
    submit({ kind: "unplace", id: opId(), project: projectId, canvas: canvasId, block });
  };

  const proposeReset = (): void => {
    if (!confirmed) return;
    submit({ kind: "reset", id: opId(), project: projectId, canvas: canvasId, expectRev: confirmed.rev });
  };

  const proposePinAdd = (p: Pos, note = ""): void => {
    submit({
      kind: "pin.add",
      id: opId(),
      project: projectId,
      canvas: canvasId,
      pin: { id: pinId(), x: Math.round(p.x), y: Math.round(p.y), note },
    });
  };

  const proposePinNote = (id: string, note: string, expect?: string): void => {
    const exp = expect ?? getPinNoteExpect(id);
    if (exp === null || exp === note) return;
    submit({
      kind: "pin.note",
      id: opId(),
      project: projectId,
      canvas: canvasId,
      pin: id,
      note,
      expect: exp,
    });
  };

  const proposePinRemove = (id: string): void => {
    submit({ kind: "pin.remove", id: opId(), project: projectId, canvas: canvasId, pin: id });
  };

  const proposePinsClear = (): void => {
    if (!confirmed) return;
    submit({ kind: "pins.clear", id: opId(), project: projectId, canvas: canvasId, expectRev: confirmed.rev });
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const off of unsubs.splice(0)) off();
    localPending.clear();
    placedNow.clear();
    for (const k of Object.keys(preferred)) delete preferred[k];
    if (ownsPort) port.dispose?.();
    resolveReady();
  };

  return {
    port,
    pending,
    portQueue,
    preferred,
    stateReady,
    connect,
    getStorePort: () => (mpPort ? mpPort.getStorePort() : null),
    getConfirmed: () => confirmed,
    getPins: () => (confirmed ? confirmed.pins : []),
    manualOf,
    manualPositions,
    getDragExpect,
    getPinNoteExpect,
    getSendCommand: () => (mpPort ? mpPort.getSendCommand() : genericSendImpl),
    setSendCommand: fn => {
      if (mpPort) mpPort.setSendCommand(fn);
      else genericSendImpl = fn;
    },
    proposeMove,
    proposePlace,
    proposeUnplace,
    proposeReset,
    proposePinAdd,
    proposePinNote,
    proposePinRemove,
    proposePinsClear,
    dispose,
  };
}
