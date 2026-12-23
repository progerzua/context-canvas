import type { CanvasSnapshot, Command, Result } from "../../state/dist/commands.js";
export interface Outcome {
    result: Result;
    snapshot: CanvasSnapshot | null;
}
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
    post(path: string, body: unknown): Promise<{
        status: number;
        body: unknown;
    }>;
    /** Open the event stream; returns close(). error() means the stream is gone (it is not reopened by the transport). */
    events(query: string, on: {
        open(): void;
        message(event: string, data: unknown): void;
        error(): void;
    }): () => void;
}
export interface ClientTimers {
    after(ms: number, fn: () => void): () => void;
}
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
export declare function createServerClient(opts: ServerClientOptions): ServerClient;
