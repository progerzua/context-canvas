import { type CanvasSnapshot } from "../../state/dist/commands.js";
import type { DiskStore, Outcome } from "./disk.js";
import type { ImportResult } from "./format.js";
export interface Timers {
    now(): number;
    /** Run fn after ms; the returned function cancels it. */
    after(ms: number, fn: () => void): () => void;
}
export type Role = "gui" | "agent";
export interface Source {
    role: Role;
    session: string;
}
export type HubEvent = {
    type: "snapshot";
    canvas: string;
    snapshot: CanvasSnapshot;
} | {
    type: "projects";
} | {
    type: "hold";
    canvas: string;
    held: boolean;
} | {
    type: "catalog";
    project: string;
    block: string;
};
export type HoldAnswer = {
    ok: true;
    lease: string;
    expiresAt: number;
} | {
    ok: false;
    reason: "unknown-canvas" | "bad-request";
    message: string;
};
export interface HubOptions {
    /** A lease lasts this long unless renewed (the page renews it while the drag goes on). */
    holdTtlMs?: number;
    /** No lease outlives this, renewals included: a stuck page cannot block the agent for ever. */
    holdMaxMs?: number;
}
export interface Hub {
    submit(raw: unknown, src: Source): Promise<Outcome>;
    /** Import an agent's material as a block, in the same queue. Pages of the project hear "catalog". */
    importBlock(raw: unknown): ImportResult;
    /** Start or renew a lease on (canvas, block) for this session. */
    hold(project: string, canvas: string, block: string, session: string): HoldAnswer;
    release(lease: string, session: string): boolean;
    /** The session is gone (page closed, connection lost): its leases end. */
    closeSession(session: string): void;
    subscribe(listener: (e: HubEvent) => void): () => void;
    /** Diagnostics: leases on a canvas and commands waiting for it. */
    status(project: string, canvas: string): {
        leases: number;
        waiting: number;
    };
}
export declare function createHub(store: DiskStore, timers: Timers, opts?: HubOptions): Hub;
