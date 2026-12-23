// Pure, DOM-free CanvasStatePort contract and in-process shared store factory.
// Takes the real core/state kernel explicitly (bound by core/frontend/store.ts for browser bundles
// and by core/state/dist/commands.js in Node tests) so dist/pure/ has zero fragile cross-package paths.
// Contract:
// - A CanvasStatePort is strictly bound to one (projectId, canvasId) and rejects foreign & global commands.
// - Command Result goes ONLY to the initiator via send(cmd); subscribers receive ONLY confirmed CanvasSnapshot.
// - Each pane unsubscribes on dispose(); closing a shared port belongs to its owner.
import type {
  CanvasSnapshot,
  Catalog,
  Command,
  Result,
  StoreState,
  canvasKey as canvasKeyFn,
  commit as commitFn,
  own as ownFn,
  seed as seedFn,
  snapshot as snapshotFn,
  validateCommand as validateCommandFn,
} from "../../state/dist/commands.js";
import type { ProjectCanvasDesc } from "./types.js";

export interface StateKernel {
  validateCommand: typeof validateCommandFn;
  commit: typeof commitFn;
  snapshot: typeof snapshotFn;
  canvasKey: typeof canvasKeyFn;
  own: typeof ownFn;
  seed: typeof seedFn;
}

export interface CommandOutcome {
  result: Result;
  snapshot: CanvasSnapshot | null;
}

/**
 * Explicit cancellation error settling an awaiting `port.send(cmd)` promise when the port's owner
 * calls `port.dispose()` before the answer returns. Never cancels a command already accepted by the store.
 */
export class PortDisposedError extends Error {
  readonly code = "port-disposed" as const;
  readonly commandId: string;
  constructor(commandId: string, message = "canvas state port was disposed while awaiting command result") {
    super(message);
    this.name = "PortDisposedError";
    this.commandId = commandId;
  }
}

/**
 * Small typed port between one or more Canvas views of a single (projectId, canvasId) and the state owner.
 * - Read current confirmed snapshot;
 * - Subscribe to confirmed CanvasSnapshot updates only (with idempotent unsubscribe);
 * - Send a typed core/state Command for this canvas and await its Result + snapshot (initiator only).
 */
export interface CanvasStatePort {
  readonly projectId: string;
  readonly canvasId: string;
  getSnapshot(): CanvasSnapshot | null;
  readonly ready: Promise<CanvasSnapshot | null>;
  subscribe(listener: (snapshot: CanvasSnapshot) => void): () => void;
  send(cmd: Command): Promise<CommandOutcome>;
  /**
   * Optional manual priority: the reader starts dragging `block` on this canvas. While held, the owner keeps
   * other writers (an agent) of this canvas waiting. Call the returned function once when the gesture ends
   * (dropped or cancelled); the owner releases only after this port's commands sent so far are answered, so the
   * reader's move always lands before a waiting change. A lease also ends on its own after a timeout or dispose.
   */
  hold?(block: string): () => void;
  dispose?(): void;
}

export interface LocalStoreOptions {
  /** Optional persistence hook passed to core/state commit(). Throwing produces a "storage" refusal. */
  persist?: (state: StoreState) => void;
  /**
   * Optional execution scheduler (e.g. `fn => setTimeout(fn, 20)` in async tests).
   * Defaults to immediate synchronous execution.
   */
  schedule?: (fn: () => void) => void;
  /** Optional observer called after each command executes through the store. */
  onCommand?: (cmd: Command, outcome: CommandOutcome) => void;
}

export interface LocalStore {
  getState(): StoreState;
  getSnapshot(projectId: string, canvasId: string): CanvasSnapshot | null;
  /**
   * Validate, apply, persist, and broadcast one command through real core/state.
   * Safe to call from any pane port OR directly from external code (agent / CLI / test).
   */
  dispatch(cmd: Command, fromCanvasKey?: string): Promise<CommandOutcome>;
  subscribe(projectId: string, canvasId: string, listener: (snapshot: CanvasSnapshot) => void): () => void;
  subscriberCount(projectId: string, canvasId: string): number;
  forCanvas(projectId: string, canvasId: string): CanvasStatePort;
}

export function createLocalStoreWith(
  kernel: StateKernel,
  initialState: StoreState,
  catalog: Catalog,
  opts: LocalStoreOptions = {},
): LocalStore {
  const { validateCommand, commit, snapshot, canvasKey, own } = kernel;
  let state: StoreState = initialState;
  const persist = opts.persist ?? (() => {});
  const listenersByCanvas = new Map<string, Set<(snap: CanvasSnapshot) => void>>();

  const targetCanvasKey = (cmd: Command): string | null => {
    if ("project" in cmd && "canvas" in cmd && typeof cmd.project === "string" && typeof cmd.canvas === "string") {
      return canvasKey(cmd.project, cmd.canvas);
    }
    return null;
  };

  const notify = (key: string, snap: CanvasSnapshot): void => {
    const set = listenersByCanvas.get(key);
    if (!set || !set.size) return;
    // Snapshot the listener set so unsubscribing inside a listener never skips siblings.
    for (const fn of [...set]) fn(snap);
  };

  const execute = (raw: Command, fromCanvasKey?: string): CommandOutcome => {
    const v = validateCommand(raw);
    if (!v.ok) {
      const kind = raw && typeof raw.kind === "string" ? raw.kind : "unknown";
      const id = raw && typeof raw.id === "string" ? raw.id : "";
      const snap = fromCanvasKey ? snapshot(state, fromCanvasKey) : null;
      const outcome: CommandOutcome = {
        result: { ok: false, kind, id, reason: "bad-command", message: v.message },
        snapshot: snap,
      };
      return outcome;
    }
    const key = targetCanvasKey(v.cmd);
    if (fromCanvasKey !== undefined && key !== fromCanvasKey) {
      const outcome: CommandOutcome = {
        result: {
          ok: false,
          kind: v.cmd.kind,
          id: v.cmd.id,
          reason: "bad-command",
          message: "a canvas port only accepts commands for its own project and canvas",
        },
        snapshot: snapshot(state, fromCanvasKey),
      };
      opts.onCommand?.(v.cmd, outcome);
      return outcome;
    }
    const prevSnap = key ? snapshot(state, key) : null;
    const r = commit(state, v.cmd, catalog, persist);
    state = r.state;
    const nextSnap = key ? snapshot(state, key) : null;
    if (key && nextSnap && (!prevSnap || nextSnap.rev > prevSnap.rev)) {
      notify(key, nextSnap);
    }
    const outcome: CommandOutcome = { result: r.result, snapshot: nextSnap };
    opts.onCommand?.(v.cmd, outcome);
    return outcome;
  };

  const dispatch = (cmd: Command, fromCanvasKey?: string): Promise<CommandOutcome> => {
    if (!opts.schedule) return Promise.resolve(execute(cmd, fromCanvasKey));
    const sched = opts.schedule;
    return new Promise<CommandOutcome>(resolve => {
      sched(() => resolve(execute(cmd, fromCanvasKey)));
    });
  };

  const subscribe = (
    projectId: string,
    canvasId: string,
    listener: (snapshot: CanvasSnapshot) => void,
  ): (() => void) => {
    const key = canvasKey(projectId, canvasId);
    let set = listenersByCanvas.get(key);
    if (!set) {
      set = new Set();
      listenersByCanvas.set(key, set);
    }
    set.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const s = listenersByCanvas.get(key);
      if (!s) return;
      s.delete(listener);
      if (!s.size) listenersByCanvas.delete(key);
    };
  };

  const getSnapshot = (projectId: string, canvasId: string): CanvasSnapshot | null =>
    snapshot(state, canvasKey(projectId, canvasId));

  const subscriberCount = (projectId: string, canvasId: string): number =>
    listenersByCanvas.get(canvasKey(projectId, canvasId))?.size ?? 0;

  const forCanvas = (projectId: string, canvasId: string): CanvasStatePort => {
    const key = canvasKey(projectId, canvasId);
    const unsubs = new Set<() => void>();
    const inflight = new Set<{ id: string; reject: (err: PortDisposedError) => void }>();
    let disposed = false;
    return {
      projectId,
      canvasId,
      getSnapshot: () => (own(state.canvases, key) ? snapshot(state, key) : null),
      ready: Promise.resolve(snapshot(state, key)),
      subscribe(listener) {
        if (disposed) return () => {};
        const off = subscribe(projectId, canvasId, listener);
        const wrapped = (): void => {
          unsubs.delete(wrapped);
          off();
        };
        unsubs.add(wrapped);
        return wrapped;
      },
      send(cmd) {
        if (disposed) return Promise.reject(new PortDisposedError(cmd.id));
        // Dispatch to the store immediately: once accepted, the store completes it even if this port is disposed.
        const raw = dispatch(cmd, key);
        return new Promise<CommandOutcome>((resolve, reject) => {
          const waiter = { id: cmd.id, reject };
          inflight.add(waiter);
          raw.then(
            outcome => {
              if (!inflight.delete(waiter)) return;
              resolve(outcome);
            },
            err => {
              if (!inflight.delete(waiter)) return;
              reject(err);
            },
          );
        });
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        for (const off of [...unsubs]) off();
        unsubs.clear();
        for (const w of [...inflight]) {
          inflight.delete(w);
          w.reject(new PortDisposedError(w.id));
        }
      },
    };
  };

  return {
    getState: () => state,
    getSnapshot,
    dispatch,
    subscribe,
    subscriberCount,
    forCanvas,
  };
}

/** Seed a LocalStore directly from a built Project page's project descriptor and block list. */
export function createProjectLocalStoreWith(
  kernel: StateKernel,
  project: { id: string; title: string; canvases: readonly ProjectCanvasDesc[] },
  blockIds: readonly string[],
  opts: LocalStoreOptions = {},
): LocalStore {
  const initial = kernel.seed([
    {
      id: project.id,
      title: project.title,
      set: project.id,
      canvases: project.canvases.map(c => ({
        id: c.id,
        title: c.title,
        placements: c.placements.map(p => ({ ...p })),
      })),
    },
  ]);
  return createLocalStoreWith(kernel, initial, { sets: { [project.id]: [...blockIds] } }, opts);
}

export type { CanvasSnapshot, Catalog, Command, Result, StoreState };
