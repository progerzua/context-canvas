// Several Spatial Views of one server Project. DOM-free: fetching, ports and mounting come in through deps.
// The page binds this to mountTilingHost. One project is on screen. Each pane has its own port and camera key.
//
// A switch of Project takes a generation number before its fetch. A later switch invalidates it, on success and
// on failure, so an answer that arrives late never replaces the project the reader already moved to.
// Remounting after a catalog change keeps each pane's port: the pane is disposed first (that flushes a pin
// draft through the port) and the same port is handed to the new pane. Closing a pane disposes the pane, then
// its port, and leaves every other pane's port alone.

export interface WorkspacePane {
  getView(): unknown;
  dispose(): void;
}

export interface WorkspacePort {
  dispose(): void;
}

export interface WorkspaceDeps {
  /** GET /api/page. Rejects with an Error (details?: string[]) when the project cannot be built. */
  fetchPage(project: string): Promise<{ data: unknown }>;
  forCanvas(project: string, canvas: string): WorkspacePort;
  /** Camera key. The page passes paneViewKey so two panes of one collection do not share a camera. */
  viewKey(project: string, canvas: string, paneId: string): string;
  /** Show a message over the workspace; "" clears it. */
  say(text: string): void;
}

export interface BoundPane {
  port: WorkspacePort;
  viewKey: string;
  data: unknown;
}

export type SwitchResult = { ok: true; data: unknown } | { ok: false };

export interface WorkspaceHost {
  /** Bump the generation. Call this before disposing the current tree, then finishSwitch with the ticket. */
  startSwitch(): number;
  /** Fetch the project for this ticket. A stale ticket does not write the cache and does not report an error. */
  finishSwitch(ticket: number, project: string): Promise<SwitchResult>;
  /**
   * Refetch one project's page. On success, mark that project's panes so disposing them keeps their ports,
   * then run rebuild (the page saves cameras, disposes the tree, and mounts it again). A switch, or a newer
   * refetch of the same project, skips this one: it does not write the cache and does not rebuild.
   * After rebuild, a slot of this project that is still alive with no pane drops its port.
   */
  remountProject(project: string, rebuild: () => void): Promise<boolean>;
  /** Page data already fetched for this project, or null. */
  cached(project: string): unknown | null;
  /**
   * The port for this pane. Same collection returns the port it already holds. A different collection
   * replaces that port. Call it only after the previous canvas of this pane has been disposed, so a pin
   * draft is flushed through the old port before that port is dropped.
   */
  adopt(paneId: string, project: string, canvas: string): BoundPane | null;
  track(paneId: string, pane: WorkspacePane): void;
  /**
   * The pane has been disposed. A remount keeps the port; a close or a view change drops it.
   * Idempotent for a pane that is already gone.
   */
  afterPaneDisposed(paneId: string): void;
  viewKeyOf(paneId: string): string | null;
  portOf(paneId: string): WorkspacePort | null;
  paneOf(paneId: string): WorkspacePane | null;
}

interface Slot {
  project: string;
  canvas: string;
  port: WorkspacePort;
  viewKey: string;
  pane: WorkspacePane | null;
  retain: boolean;
  alive: boolean;
}

/**
 * Wrap a pane so its own dispose (pin-draft flush, unsubscribe) runs before the host drops the port.
 * A second dispose is a no-op, so a retained remount cannot drop the port by disposing twice.
 */
export function bindPaneDispose<Pane extends WorkspacePane>(pane: Pane, paneId: string, host: Pick<WorkspaceHost, "afterPaneDisposed">): Pane {
  const dispose = pane.dispose.bind(pane);
  let done = false;
  pane.dispose = () => {
    if (done) return;
    done = true;
    dispose();
    host.afterPaneDisposed(paneId);
  };
  return pane;
}

export function createWorkspaceHost(deps: WorkspaceDeps): WorkspaceHost {
  let epoch = 0;
  let pageEpoch = 0;
  const cache = new Map<string, unknown>();
  const slots = new Map<string, Slot>();

  const sayError = (error: unknown, prefix: string): void => {
    const details = (error as { details?: unknown }).details;
    const message = error instanceof Error ? error.message : String(error);
    deps.say(`${prefix}${message}${Array.isArray(details) ? "\n" + details.join("\n") : ""}`);
  };

  const startSwitch = (): number => {
    pageEpoch += 1;
    return ++epoch;
  };

  const finishSwitch = async (ticket: number, project: string): Promise<SwitchResult> => {
    if (ticket !== epoch) return { ok: false };
    let page: { data: unknown };
    try {
      page = await deps.fetchPage(project);
    } catch (error) {
      if (ticket !== epoch) return { ok: false };
      sayError(error, "Сторінку проєкту не зібрано: ");
      return { ok: false };
    }
    if (ticket !== epoch) return { ok: false };
    cache.set(project, page.data);
    return { ok: true, data: page.data };
  };

  const remountProject = async (project: string, rebuild: () => void): Promise<boolean> => {
    const switchTicket = epoch;
    const pageTicket = ++pageEpoch;
    let page: { data: unknown };
    try {
      page = await deps.fetchPage(project);
    } catch (error) {
      if (switchTicket !== epoch || pageTicket !== pageEpoch) return false;
      sayError(error, "Новий стан не показано: ");
      return false;
    }
    if (switchTicket !== epoch || pageTicket !== pageEpoch) return false;
    cache.set(project, page.data);
    for (const slot of slots.values()) {
      if (slot.project === project && slot.alive) slot.retain = true;
    }
    try {
      rebuild();
      return true;
    } finally {
      // A retained dispose leaves the slot alive with no pane, so the port can be reused.
      // Anything rebuild did not mount again (a leaf gone from the tree, or a throw halfway)
      // must drop that port here, or the canvas stays on the event stream forever.
      for (const [paneId, slot] of [...slots]) {
        if (slot.project !== project || !slot.alive || slot.pane !== null) continue;
        slot.alive = false;
        slot.retain = false;
        slots.delete(paneId);
        slot.port.dispose();
      }
      for (const slot of slots.values()) {
        if (slot.project === project) slot.retain = false;
      }
    }
  };

  const cached = (project: string): unknown | null => (cache.has(project) ? cache.get(project) ?? null : null);

  const adopt = (paneId: string, project: string, canvas: string): BoundPane | null => {
    if (!cache.has(project)) return null;
    const data = cache.get(project);
    const prev = slots.get(paneId);
    if (prev && prev.alive && prev.project === project && prev.canvas === canvas) {
      return { port: prev.port, viewKey: prev.viewKey, data };
    }
    if (prev?.alive) {
      prev.alive = false;
      slots.delete(paneId);
      prev.port.dispose();
    }
    const port = deps.forCanvas(project, canvas);
    const viewKey = deps.viewKey(project, canvas, paneId);
    slots.set(paneId, { project, canvas, port, viewKey, pane: null, retain: false, alive: true });
    return { port, viewKey, data };
  };

  const track = (paneId: string, pane: WorkspacePane): void => {
    const slot = slots.get(paneId);
    if (slot && slot.alive) slot.pane = pane;
  };

  const afterPaneDisposed = (paneId: string): void => {
    const slot = slots.get(paneId);
    if (!slot || !slot.alive) return;
    if (slot.retain) {
      slot.retain = false;
      slot.pane = null;
      return;
    }
    slot.alive = false;
    slot.pane = null;
    slots.delete(paneId);
    slot.port.dispose();
  };

  return {
    startSwitch,
    finishSwitch,
    remountProject,
    cached,
    adopt,
    track,
    afterPaneDisposed,
    viewKeyOf: paneId => slots.get(paneId)?.viewKey ?? null,
    portOf: paneId => {
      const slot = slots.get(paneId);
      return slot && slot.alive ? slot.port : null;
    },
    paneOf: paneId => {
      const slot = slots.get(paneId);
      return slot && slot.alive ? slot.pane : null;
    },
  };
}
