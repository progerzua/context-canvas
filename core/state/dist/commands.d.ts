export interface Pos {
    x: number;
    y: number;
}
/** A block on a canvas. manual: the reader's position; null = no manual position, the page places it. */
export interface Placement {
    manual: Pos | null;
}
/** A pin: a point on a canvas in world coordinates, numbered for the reader ("P3"). */
export interface Pin {
    id: string;
    n: number;
    x: number;
    y: number;
    note: string;
}
/** One step of a Collection's tour: one target (a block of the canvas), with its own comment. occurrence is the
 *  step's stable id in its tour: the same block twice is two occurrences. range: lines the block shows. */
export interface TourStep {
    occurrence: string;
    block: string;
    range?: [number, number];
    caption: string;
    title?: string;
}
/** A tour of a Collection (a canvas): its own route through its blocks. Never empty. */
export interface Tour {
    id: string;
    title: string;
    steps: TourStep[];
}
/** One canvas. rev grows by one on every applied change of this canvas (placements, pins and tours together). */
export interface CanvasState {
    rev: number;
    title: string;
    placements: Record<string, Placement>;
    pins: Pin[];
    /** The last manual position of blocks taken off this canvas, used when they come back (place without "to"). */
    remembered: Record<string, Pos>;
    /** Positions and pins of an earlier version were imported (once). */
    imported: boolean;
    /** The Collection's own tours. State written before tours existed may lack it: read it through toursOf. */
    tours: Tour[];
}
export interface ProjectInfo {
    id: string;
    title: string;
    set: string;
    canvases: string[];
}
/** What a command id was used for, and its answer: a retry gets the same answer, another use of the id is refused. */
export interface DoneEntry {
    fp: string;
    result: Result;
}
export interface StoreState {
    projects: ProjectInfo[];
    /** By key "project~canvas". */
    canvases: Record<string, CanvasState>;
    done: Record<string, DoneEntry>;
    doneOrder: string[];
}
/** What the store knows from the build: the block sets (a project draws its blocks from one). */
export interface Catalog {
    sets: Record<string, string[]>;
    /** The lines each block shows, by block set and then block id ("C1" of two sets may show different lines). A block
     *  absent here has no known lines (none to show, or the code could not be read): a tour step cannot name its lines. */
    lines?: Record<string, Record<string, number[]>>;
}
/** What a canvas page sees: the confirmed state of one canvas. imported: the one-time import of an earlier
 *  version's positions and pins was done, so the page does not offer it again. */
export interface CanvasSnapshot {
    rev: number;
    placements: Record<string, Placement>;
    pins: Pin[];
    imported: boolean;
    tours: Tour[];
}
interface Base {
    id: string;
}
interface OnCanvas extends Base {
    project: string;
    canvas: string;
}
export interface MoveCmd extends OnCanvas {
    kind: "move";
    block: string;
    expect: Pos | null;
    to: Pos | null;
}
/** to: a position the page chose; null: automatic; absent: the remembered position if any, else automatic. */
export interface PlaceCmd extends OnCanvas {
    kind: "place";
    block: string;
    to?: Pos | null;
}
export interface UnplaceCmd extends OnCanvas {
    kind: "unplace";
    block: string;
}
export interface ResetCmd extends OnCanvas {
    kind: "reset";
    expectRev: number;
}
export interface PinAddCmd extends OnCanvas {
    kind: "pin.add";
    pin: {
        id: string;
        x: number;
        y: number;
        note: string;
    };
}
export interface PinNoteCmd extends OnCanvas {
    kind: "pin.note";
    pin: string;
    note: string;
    expect: string;
}
export interface PinRemoveCmd extends OnCanvas {
    kind: "pin.remove";
    pin: string;
}
export interface PinsClearCmd extends OnCanvas {
    kind: "pins.clear";
    expectRev: number;
}
export interface ImportLegacyCmd extends OnCanvas {
    kind: "import.legacy";
    positions: Record<string, Pos>;
    pins: {
        x: number;
        y: number;
        note: string;
    }[];
}
export interface ProjectCreateCmd extends Base {
    kind: "project.create";
    title: string;
    set: string;
}
export interface CanvasCreateCmd extends Base {
    kind: "canvas.create";
    project: string;
    title: string;
}
/** A new tour of the canvas: every target placed on it, every range fully shown by its block. */
export interface TourCreateCmd extends OnCanvas {
    kind: "tour.create";
    tour: Tour;
}
/** A step into a tour, before the step "before" (null: at the end). */
export interface TourStepAddCmd extends OnCanvas {
    kind: "tour.step.add";
    tour: string;
    step: TourStep;
    before: string | null;
}
/** New text or range of a step, if the step is still exactly "expect". The target never changes (that is a new occurrence).
 *  title "" removes the title; range null removes the range. A step whose block is off the canvas keeps its range. */
export interface TourStepEditCmd extends OnCanvas {
    kind: "tour.step.edit";
    tour: string;
    occurrence: string;
    set: {
        caption?: string;
        title?: string;
        range?: [number, number] | null;
    };
    expect: TourStep;
}
/** Remove a step that is still exactly "expect". The last step is never removed alone: a tour has steps. */
export interface TourStepRemoveCmd extends OnCanvas {
    kind: "tour.step.remove";
    tour: string;
    occurrence: string;
    expect: TourStep;
}
/** Remove a tour that is still exactly "expect" (all of it: title, steps in order, each step's fields). */
export interface TourRemoveCmd extends OnCanvas {
    kind: "tour.remove";
    tour: string;
    expect: Tour;
}
export type Command = MoveCmd | PlaceCmd | UnplaceCmd | ResetCmd | PinAddCmd | PinNoteCmd | PinRemoveCmd | PinsClearCmd | ImportLegacyCmd | ProjectCreateCmd | CanvasCreateCmd | TourCreateCmd | TourStepAddCmd | TourStepEditCmd | TourStepRemoveCmd | TourRemoveCmd;
export type Kind = Command["kind"];
export type Reason = "stale" | "unknown-project" | "unknown-canvas" | "unknown-block" | "not-placed" | "already-placed" | "unknown-pin" | "duplicate-pin" | "already-imported" | "id-reused" | "bad-command" | "storage" | "unknown-tour" | "duplicate-tour" | "unknown-step" | "duplicate-step" | "last-step" | "bad-lines";
interface CanvasDone {
    id: string;
    canvas: string;
    rev: number;
}
export type Done = ({
    ok: true;
    kind: "move" | "place";
} & CanvasDone & {
    block: string;
    placement: Placement;
}) | ({
    ok: true;
    kind: "unplace";
} & CanvasDone & {
    block: string;
}) | ({
    ok: true;
    kind: "reset" | "pins.clear";
} & CanvasDone) | ({
    ok: true;
    kind: "pin.add" | "pin.note";
} & CanvasDone & {
    pin: Pin;
}) | ({
    ok: true;
    kind: "pin.remove";
} & CanvasDone & {
    pin: string;
}) | ({
    ok: true;
    kind: "import.legacy";
} & CanvasDone & {
    positions: number;
    pins: number;
}) | {
    ok: true;
    kind: "project.create";
    id: string;
    project: string;
} | {
    ok: true;
    kind: "canvas.create";
    id: string;
    project: string;
    canvas: string;
} | ({
    ok: true;
    kind: "tour.create" | "tour.step.add" | "tour.step.edit" | "tour.step.remove";
} & CanvasDone & {
    tour: Tour;
}) | ({
    ok: true;
    kind: "tour.remove";
} & CanvasDone & {
    tour: string;
});
export interface Refusal {
    ok: false;
    kind: Kind | "unknown";
    id: string;
    reason: Reason;
    message: string;
    canvas?: string;
    rev?: number;
    current?: unknown;
}
export type Result = Done | Refusal;
export declare const DONE_LIMIT = 500;
export declare const canvasKey: (project: string, canvas: string) => string;
/** A record's own value for a key, never one inherited from Object.prototype. */
export declare function own<T>(o: Record<string, T>, k: string): T | undefined;
/** A stable fingerprint of a command (keys sorted), to tell a retry from another use of the same id. */
export declare function fingerprint(v: unknown): string;
/** A short id from a title: Ukrainian and Russian letters transliterated, at most 40 characters, unique in `taken`. */
export declare function slug(title: string, taken: Set<string>): string;
export declare const TOUR_LIMITS: {
    readonly steps: 500;
    readonly caption: 2000;
    readonly title: 200;
};
/** Problems of one step's shape; `where` names the step in each message. */
export declare function checkTourStep(v: unknown, where: string): string[];
/** Problems of a tour's shape: id, title, non-empty steps with distinct occurrences. */
export declare function checkTour(v: unknown, where: string): string[];
/** A step in its canonical shape (fields in one order, no empty optionals): what is stored and compared. */
export declare function cleanStep(s: TourStep): TourStep;
export declare function cleanTour(t: Tour): Tour;
type Check = {
    ok: true;
    cmd: Command;
} | {
    ok: false;
    message: string;
};
export declare function validateCommand(v: unknown): Check;
/** The tours of a canvas; [] for state written before tours existed (a browser's stored state, an old file). */
export declare function toursOf(c: {
    tours?: unknown;
}): Tour[];
export declare function snapshot(state: StoreState, key: string): CanvasSnapshot | null;
/**
 * Apply one command. Pure: returns the next state (the input is not changed) and the result.
 * - An id already used for the same command returns its stored answer and changes nothing (a retry or a late
 *   duplicate never applies twice and never takes a canvas back to an older revision); used for a different
 *   command, it is refused ("id-reused") and changes nothing.
 * - Refusals are recorded like successes, except "storage" (made by commit when the write failed: nothing was
 *   recorded then, so a retry can succeed).
 */
export declare function applyCommand(state: StoreState, cmd: Command, catalog: Catalog): {
    state: StoreState;
    result: Result;
};
/**
 * Apply and persist together: the state and the result of the id in one write. If the write fails, the previous
 * state is kept, nothing is recorded, and the answer is a visible "storage" refusal (a retry can then succeed).
 */
export declare function commit(state: StoreState, cmd: Command, catalog: Catalog, persist: (s: StoreState) => void): {
    state: StoreState;
    result: Result;
};
/** The page side: may a snapshot replace the confirmed one? Only if it is not older. */
export declare function newer(local: {
    rev: number;
} | null, incoming: {
    rev: number;
}): boolean;
/** An empty store, or one seeded from the build's projects (placements from the descriptions). */
export declare function seed(projects: {
    id: string;
    title: string;
    set: string;
    canvases: {
        id: string;
        title: string;
        placements: {
            block: string;
            x?: number;
            y?: number;
        }[];
    }[];
}[]): StoreState;
export {};
