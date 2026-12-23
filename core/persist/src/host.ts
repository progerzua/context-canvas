// The GUI host's one pane: which canvas is open, its port, its pane, and the page data requests behind them.
// DOM-free: fetching, mounting and the screen come in through HostDeps (gui.html binds them; tests mock them).
//
// Every request that ends in a mount (open, remount after a new block, reset after the server's state went back)
// takes the next generation number; after its await it acts only if it is still the latest, on success and on
// failure alike. So answers that come back out of order (A → B → A, answered 3, 2, 1) mount only the latest, a late
// error never covers a working page, and there is always at most one live pane, one port and one rev subscription.

export interface HostPort {
  subscribe(listener: (snapshot: { rev: number }) => void): () => void;
  dispose(): void;
}
export interface HostPane {
  getView(): unknown;
  dispose(): void;
}
export interface HostDeps<Port extends HostPort, Pane extends HostPane> {
  /** The page data of a project (GET /api/page); rejects with an Error (details?: string[]) on failure. */
  fetchPage(project: string): Promise<{ data: unknown }>;
  forCanvas(project: string, canvas: string): Port;
  mount(data: unknown, port: Port, viewKey: string): Pane;
  saveView(viewKey: string, view: unknown): void;
  /** Show a message over the canvas area; "" clears it. */
  say(text: string): void;
  onRev(rev: number): void;
}

export interface Host<Port, Pane> {
  /** Show this canvas (null: the project has none). Resolves when this request is settled or superseded. */
  open(project: string, canvas: string | null): Promise<void>;
  /** New page data for the open canvas of this project (a block was imported or updated), the same port. */
  remount(project: string): Promise<void>;
  /** The server's state of this canvas went back: a fresh pane takes it from the port. */
  reset(project: string, canvas: string): Promise<void>;
  current(): { project: string | null; canvas: string | null };
  pane(): Pane | null;
  port(): Port | null;
  remounts(): number;
}

export const viewKeyOf = (project: string, canvas: string): string => `persist-gui:view:${project}~${canvas}`;

export function createHost<Port extends HostPort, Pane extends HostPane>(deps: HostDeps<Port, Pane>): Host<Port, Pane> {
  let seq = 0;
  let cur: { project: string | null; canvas: string | null } = { project: null, canvas: null };
  let pane: Pane | null = null;
  let port: Port | null = null;
  let unsubRev: (() => void) | null = null;
  let remounts = 0;

  const release = (): void => {
    pane?.dispose(); pane = null;
    unsubRev?.(); unsubRev = null;
    port?.dispose(); port = null;
  };

  const open = async (project: string, canvas: string | null): Promise<void> => {
    const gen = ++seq;
    cur = { project, canvas };
    // The host owns the port; the pane only unsubscribes when it is disposed.
    release();
    if (canvas === null) { deps.say("У цьому проєкті ще немає канвасів."); return; }
    let page: { data: unknown };
    try { page = await deps.fetchPage(project); }
    catch (e) {
      if (gen !== seq) return;                                   // a newer request owns the screen
      const details = (e as { details?: unknown }).details;
      deps.say(`Сторінку проєкту не зібрано: ${e instanceof Error ? e.message : String(e)}${Array.isArray(details) ? "\n" + details.join("\n") : ""}`);
      return;
    }
    if (gen !== seq) return;
    deps.say("");
    port = deps.forCanvas(project, canvas);
    unsubRev = port.subscribe(s => deps.onRev(s.rev));
    pane = deps.mount(page.data, port, viewKeyOf(project, canvas));
  };

  const remount = async (project: string): Promise<void> => {
    if (!pane || !port || project !== cur.project || cur.canvas === null) return;
    const gen = ++seq;
    const at = { project, canvas: cur.canvas };
    let page: { data: unknown };
    try { page = await deps.fetchPage(project); }
    catch (e) {
      if (gen !== seq) return;
      deps.say(`Новий стан не показано: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (gen !== seq || !pane || !port) return;
    // Disposing the pane flushes its note drafts through the same port; the view comes back from viewStorage.
    deps.saveView(viewKeyOf(at.project, at.canvas), pane.getView());
    pane.dispose();
    pane = deps.mount(page.data, port, viewKeyOf(at.project, at.canvas));
    remounts++;
  };

  const reset = async (project: string, canvas: string): Promise<void> => {
    if (project !== cur.project || canvas !== cur.canvas) return;
    await remount(project);
  };

  return { open, remount, reset, current: () => ({ ...cur }), pane: () => pane, port: () => port, remounts: () => remounts };
}
