import type { Placement, Pos, Tour } from "./commands.js";
/** What the read model needs to know about a project's blocks, canvases and imported reviews. */
export interface ProjectInput {
    id: string;
    blocks: BlockInput[];
    canvases: CanvasInput[];
    /** The tours of the imported reviews, as written there (local block ids). */
    imported: ImportedTourInput[];
}
export interface BlockInput {
    /** Global id: "C1" for the project's own, "ns/C1" for an imported review's. */
    gid: string;
    /** "" for the project's own blocks. */
    ns: string;
    kind: string;
    /** Line numbers the block shows; null when the block has no lines (an explanation, a comment). */
    lines: number[] | null;
}
export interface CanvasInput {
    id: string;
    title: string;
    placements: {
        block: string;
        x?: number;
        y?: number;
    }[];
}
export interface ImportedTourInput {
    ns: string;
    id: string;
    title: string;
    steps: {
        title: string;
        caption: string;
        note?: string;
        focus: {
            block: string;
            a?: number;
            b?: number;
        }[];
    }[];
}
/** The live state of one canvas, when a store has it (the snapshot's placements, in their order). */
export interface CanvasStateInput {
    placements: Record<string, Placement>;
}
/** A tour of a Collection as its author gives it (and as the canvas stores it): one target per step. */
export type TourInput = Tour;
export interface CollectionRef {
    project: string;
    collection: string;
}
/** One block of a Collection: its place in the reading order (0-based) and its manual position (null: automatic). */
export interface Member {
    block: string;
    index: number;
    manual: Pos | null;
}
/** on: the target is in the Collection; off-collection: it was taken off (the step keeps its text and range). */
export type TargetStatus = "on" | "off-collection";
export interface Target {
    block: string;
    range: {
        a: number;
        b: number;
    } | null;
    status: TargetStatus;
}
/** The address of a step: stable across reads, independent of the step's number. */
export interface StepAddress extends CollectionRef {
    tour: string;
    occurrence: string;
}
export interface OwnStep {
    kind: "single";
    n: number;
    address: StepAddress;
    title: string;
    caption: string;
    target: Target;
}
export interface OwnTour {
    kind: "collection";
    id: string;
    title: string;
    steps: OwnStep[];
}
/** A step of an old tour: several targets explained together. Never split, never duplicated. */
export interface GroupStep {
    kind: "group";
    n: number;
    address: StepAddress;
    title: string;
    caption: string;
    note: string | null;
    targets: Target[];
}
/** An imported review's tour, readable on a Collection that holds at least one block of its namespace. */
export interface ImportedRoute {
    kind: "imported";
    id: string;
    ns: string;
    title: string;
    steps: GroupStep[];
}
export interface Collection extends CollectionRef {
    title: string;
    members: Member[];
    tours: OwnTour[];
    routes: ImportedRoute[];
}
export type Result<T> = {
    ok: true;
    value: T;
} | {
    ok: false;
    errors: string[];
};
/**
 * Check a tour of a Collection as its author gives it (the boundary: JSON from a file, the CLI or the server).
 * Every target must be a member of this Collection now; the lines of a range must be shown by the block.
 */
export declare function validateTour(p: ProjectInput, collection: string, state: CanvasStateInput | null, raw: unknown): Result<TourInput>;
/**
 * The read model of one Collection. tours: the Collection's own tours (already validated when they were made);
 * a target taken off the Collection since then reads as off-collection and comes back "on" when it is placed again.
 * A target that is no longer a block of the project at all is an error: the read never guesses.
 */
export declare function readCollection(p: ProjectInput, collection: string, state: CanvasStateInput | null, tours?: readonly TourInput[]): Result<Collection>;
/**
 * The input of the read model from the model of core/lib/project.mjs loadProject (after resolveProject, so code
 * blocks carry their shown lines). Checked at runtime: the model comes from JavaScript.
 */
export declare function projectInput(model: unknown): Result<ProjectInput>;
