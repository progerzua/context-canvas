// The page's side of the local server: CanvasStatePort over HTTP (commands) and one event stream (confirmed state).
// DOM-free: the transport (fetch / EventSource in the page, node:http in tests) and the timers are injected.
//
// - One event stream per page, for every canvas this page has a port of; reopened when that set changes and after a
//   failure (with backoff). On every (re)connect the server sends the current confirmed snapshot of each canvas, so
//   nothing changed while away is missed; a snapshot is taken only if its rev is newer than the one held.
// - A command is sent until the server answers: a lost answer or a dropped connection is retried with the same id,
//   which the server applies once. The pending count and the last error are visible through status().
// - hold(block) takes a lease for the reader's drag and renews it; its release waits until this port's commands
//   sent so far are answered, so the reader's move lands before any waiting agent change.
import type { CanvasSnapshot, Command, Result } from "../../state/dist/commands.js";

export interface Outcome { result: Result; snapshot: CanvasSnapshot | null }

/** Structurally the CanvasStatePort of core/frontend/pure/store.ts. */
export interface ServerCanvasPort {
  readonly projectId: string;
  readonly canvasId: string;
  getSnapshot(): CanvasSnapshot | null;
  readonly ready: Promise<CanvasSnapshot | null>;
  subscribe(listener: (snapshot: CanvasSnapshot) => void): () => void;
  send(cmd: Command): Promise<Outcome>;
  hold(block: string): () => void;
  dispose(): void;
}

export interface Transport {
  /** POST JSON; rejects only when no HTTP answer arrived (network, server down). */
  post(path: string, body: unknown): Promise<{ status: number; body: unknown }>;
  /** Open the event stream; returns close(). error() means the stream is gone (it is not reopened by the transport). */
  events(query: string, on: { open(): void; message(event: string, data: unknown): void; error(): void }): () => void;
}

export interface ClientTimers { after(ms: number, fn: () => void): () => void }

export interface ClientStatus {
  /** The event stream is open. */
  connected: boolean;
  /** Commands sent and not answered yet (not saved yet). */
  pending: number;
  /** The last transport or write problem, cleared by the next success. */
  lastError: string | null;
}

export interface ServerClientOptions {
  transport: Transport;
  timers: ClientTimers;
  /** This page load: the server ends its drags when the last stream of the session closes. */
  session: string;
  /** Error used to settle a send() of a disposed port (the page passes its PortDisposedError). */
  disposedError?: (commandId: string) => Error;
  /** Delay before retry number n (1, 2, …). */
  backoff?: (n: number) => number;
}

export interface ServerClient {
  forCanvas(project: string, canvas: string): ServerCanvasPort;
  status(): ClientStatus;
  onStatus(fn: (s: ClientStatus) => void): () => void;
  /** The list of projects or canvases changed on the server. */
  onProjects(fn: () => void): () => void;
  /** A block of this project was imported or updated: its page data (catalog) changed. */
  onCatalog(fn: (project: string, block: string) => void): () => void;
  /**
   * After a reconnect the server's state of this canvas is older than (or differs at the same rev from) what the page
   * holds, e.g. a canvas file was put back with git while the server was down. Pages only accept newer revs, so the
   * host must remount the pane: the port already holds the server's state.
   */
  onReset(fn: (project: string, canvas: string) => void): () => void;
  dispose(): void;
}

interface CanvasEntry {
  key: string;
  confirmed: CanvasSnapshot | null;
  listeners: Set<(s: CanvasSnapshot) => void>;
  readyResolve: (s: CanvasSnapshot | null) => void;
  ready: Promise<CanvasSnapshot | null>;
  ports: number;
  /** The next snapshot is the first of a (re)opened stream: it is the server's word, whatever its rev. */
  resync: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isSnapshot = (v: unknown): v is CanvasSnapshot => isObj(v) && Number.isInteger(v.rev) && isObj(v.placements) && Array.isArray(v.pins);
const isOutcome = (v: unknown): v is Outcome => isObj(v) && isObj(v.result) && typeof v.result.ok === "boolean" && (v.snapshot === null || isSnapshot(v.snapshot));

export function createServerClient(opts: ServerClientOptions): ServerClient {
  const { transport, timers, session } = opts;
  const backoff = opts.backoff ?? (n => Math.min(5000, 250 * 2 ** (n - 1)));
  const disposedError = opts.disposedError ?? ((id: string) => Object.assign(new Error("canvas state port was disposed while awaiting command result"), { code: "port-disposed", commandId: id }));
  const canvases = new Map<string, CanvasEntry>();
  const statusFns = new Set<(s: ClientStatus) => void>();
  const projectFns = new Set<() => void>();
  const catalogFns = new Set<(project: string, block: string) => void>();
  const resetFns = new Set<(project: string, canvas: string) => void>();
  let st: ClientStatus = { connected: false, pending: 0, lastError: null };
  let disposed = false;
  let closeStream: (() => void) | null = null;
  let cancelReopen: (() => void) | null = null;
  let streamFailures = 0;

  const setStatus = (patch: Partial<ClientStatus>): void => {
    st = { ...st, ...patch };
    for (const fn of [...statusFns]) fn(st);
  };

  const accept = (e: CanvasEntry, snap: CanvasSnapshot): void => {
    if (e.confirmed && snap.rev <= e.confirmed.rev) return;
    e.confirmed = snap;
    e.readyResolve(snap);
    for (const fn of [...e.listeners]) fn(snap);
  };

  // ── the event stream ──
  const openStream = (): void => {
    closeStream?.();
    closeStream = null;
    cancelReopen?.();
    cancelReopen = null;
    if (disposed || !canvases.size) { setStatus({ connected: false }); return; }
    const q = [["session", session], ...[...canvases.keys()].map(k => ["canvas", k])].map(([k, v]) => `${k}=${encodeURIComponent(v ?? "")}`).join("&");
    let gone = false;
    const close = transport.events(q, {
      open() {
        if (gone) return;
        streamFailures = 0;
        for (const e of canvases.values()) e.resync = true;
        setStatus({ connected: true });
      },
      message(event, data) {
        if (gone || !isObj(data)) return;
        if (event === "snapshot" && typeof data.canvas === "string" && isSnapshot(data.snapshot)) {
          const e = canvases.get(data.canvas);
          if (e && e.resync) {
            e.resync = false;
            const held = e.confirmed, snap = data.snapshot;
            if (held && (snap.rev < held.rev || (snap.rev === held.rev && JSON.stringify(snap) !== JSON.stringify(held)))) {
              e.confirmed = snap;
              const i = e.key.indexOf("~");
              for (const fn of [...resetFns]) fn(e.key.slice(0, i), e.key.slice(i + 1));
              return;
            }
          }
          if (e) accept(e, data.snapshot);
        } else if (event === "projects") for (const fn of [...projectFns]) fn();
        else if (event === "catalog" && typeof data.project === "string" && typeof data.block === "string") {
          for (const fn of [...catalogFns]) fn(data.project, data.block);
        }
      },
      error() {
        if (gone) return;
        gone = true;
        closeStream = null;
        setStatus({ connected: false, lastError: "no connection to the server" });
        if (!disposed) cancelReopen = timers.after(backoff(++streamFailures), openStream);
      },
    });
    closeStream = () => { gone = true; close(); };
  };

  // ── commands: sent until answered, the same id each time ──
  const post = (path: string, body: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      let tries = 0;
      const attempt = (): void => {
        transport.post(path, body).then(
          r => {
            if (r.status >= 500) return retry(`server error ${r.status}`);
            if (r.status !== 200) return reject(new Error(isObj(r.body) && typeof r.body.error === "string" ? r.body.error : `HTTP ${r.status}`));
            resolve(r.body);
          },
          err => retry(err instanceof Error ? err.message : String(err)),
        );
      };
      const retry = (why: string): void => {
        setStatus({ lastError: why });
        if (disposed) return reject(new Error(why));
        timers.after(backoff(++tries), attempt);
      };
      attempt();
    });

  const forCanvas = (project: string, canvas: string): ServerCanvasPort => {
    const key = `${project}~${canvas}`;
    let e = canvases.get(key);
    const isNew = !e;
    if (!e) {
      let readyResolve: (s: CanvasSnapshot | null) => void = () => {};
      const ready = new Promise<CanvasSnapshot | null>(r => { readyResolve = r; });
      e = { key, confirmed: null, listeners: new Set(), readyResolve, ready, ports: 0, resync: true };
      canvases.set(key, e);
    }
    const entry = e;
    entry.ports++;
    if (isNew) openStream();

    const mine = new Set<(s: CanvasSnapshot) => void>();
    const waiters = new Set<{ id: string; reject: (err: Error) => void }>();
    let sent: Promise<void> = Promise.resolve();          // settles when every command sent so far is answered
    let portDisposed = false;

    return {
      projectId: project,
      canvasId: canvas,
      getSnapshot: () => entry.confirmed,
      ready: entry.ready,
      subscribe(fn) {
        if (portDisposed) return () => {};
        entry.listeners.add(fn);
        mine.add(fn);
        return () => { entry.listeners.delete(fn); mine.delete(fn); };
      },
      send(cmd) {
        if (portDisposed) return Promise.reject(disposedError(cmd.id));
        setStatus({ pending: st.pending + 1 });
        // Once handed to the client, the command is sent until answered, even if this port is disposed meanwhile.
        const answer = post("/api/cmd", { cmd, role: "gui", session }).then(
          body => {
            setStatus({ pending: st.pending - 1 });
            if (!isOutcome(body)) throw new Error("the server sent an answer of unknown shape");
            const r = body.result;
            if (!r.ok && r.reason === "storage") setStatus({ lastError: r.message });
            else setStatus({ lastError: null });
            if (body.snapshot) accept(entry, body.snapshot);
            return body;
          },
          err => { setStatus({ pending: st.pending - 1 }); throw err; },
        );
        // Only the moment matters, not the answers: the chain keeps no outcome (it would grow with every command).
        sent = Promise.all([sent, answer]).then(() => {}, () => {});
        return new Promise<Outcome>((resolve, reject) => {
          const w = { id: cmd.id, reject };
          waiters.add(w);
          answer.then(
            o => { if (waiters.delete(w)) resolve(o); },
            err => { if (waiters.delete(w)) reject(err instanceof Error ? err : new Error(String(err))); },
          );
        });
      },
      hold(block) {
        let released = false;
        let cancelRenew: (() => void) | null = null;
        let lease: string | null = null;
        const free = (id: string): void => {
          // Release after the reader's own commands are answered: the drop lands first.
          sent.then(() => { post("/api/release", { lease: id, session }).catch(() => {}); });
        };
        const take = (): void => {
          if (released) return;
          post("/api/hold", { project, canvas, block, session }).then(body => {
            if (!isObj(body) || body.ok !== true || typeof body.lease !== "string") return;
            // The gesture ended before the lease came back: give it up at once instead of leaving it to the TTL.
            if (released) { free(body.lease); return; }
            lease = body.lease;
            const left = typeof body.expiresAt === "number" ? body.expiresAt - Date.now() : 15_000;
            cancelRenew = timers.after(Math.max(500, left / 2), take);
          }, () => {});
        };
        take();
        return () => {
          if (released) return;
          released = true;
          cancelRenew?.();
          if (lease) free(lease);
        };
      },
      dispose() {
        if (portDisposed) return;
        portDisposed = true;
        for (const fn of mine) entry.listeners.delete(fn);
        mine.clear();
        for (const w of [...waiters]) { waiters.delete(w); w.reject(disposedError(w.id)); }
        if (--entry.ports === 0) {
          canvases.delete(key);
          openStream();
        }
      },
    };
  };

  return {
    forCanvas,
    status: () => st,
    onStatus(fn) { statusFns.add(fn); return () => { statusFns.delete(fn); }; },
    onProjects(fn) { projectFns.add(fn); return () => { projectFns.delete(fn); }; },
    onCatalog(fn) { catalogFns.add(fn); return () => { catalogFns.delete(fn); }; },
    onReset(fn) { resetFns.add(fn); return () => { resetFns.delete(fn); }; },
    dispose() {
      if (disposed) return;
      disposed = true;
      closeStream?.();
      cancelReopen?.();
      transport.post("/api/close", { session }).catch(() => {});
      setStatus({ connected: false });
    },
  };
}
