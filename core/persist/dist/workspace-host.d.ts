export interface WorkspacePane {
    getView(): unknown;
    dispose(): void;
}
export interface WorkspacePort {
    dispose(): void;
}
export interface WorkspaceDeps {
    /** GET /api/page. Rejects with an Error (details?: string[]) when the project cannot be built. */
    fetchPage(project: string): Promise<{
        data: unknown;
    }>;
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
export type SwitchResult = {
    ok: true;
    data: unknown;
} | {
    ok: false;
};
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
/**
 * Wrap a pane so its own dispose (pin-draft flush, unsubscribe) runs before the host drops the port.
 * A second dispose is a no-op, so a retained remount cannot drop the port by disposing twice.
 */
export declare function bindPaneDispose<Pane extends WorkspacePane>(pane: Pane, paneId: string, host: Pick<WorkspaceHost, "afterPaneDisposed">): Pane;
export declare function createWorkspaceHost(deps: WorkspaceDeps): WorkspaceHost;
