export interface HostPort {
    subscribe(listener: (snapshot: {
        rev: number;
    }) => void): () => void;
    dispose(): void;
}
export interface HostPane {
    getView(): unknown;
    dispose(): void;
}
export interface HostDeps<Port extends HostPort, Pane extends HostPane> {
    /** The page data of a project (GET /api/page); rejects with an Error (details?: string[]) on failure. */
    fetchPage(project: string): Promise<{
        data: unknown;
    }>;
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
    current(): {
        project: string | null;
        canvas: string | null;
    };
    pane(): Pane | null;
    port(): Port | null;
    remounts(): number;
}
export declare const viewKeyOf: (project: string, canvas: string) => string;
export declare function createHost<Port extends HostPort, Pane extends HostPane>(deps: HostDeps<Port, Pane>): Host<Port, Pane>;
