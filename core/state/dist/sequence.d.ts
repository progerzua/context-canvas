import type { Collection, CollectionRef, StepAddress } from "./collection.js";
import type { BlockAddress, GroupShape, LineRange, Provenance, ReadingSource, Result, SequentialState } from "./reading.js";
/** The origin of each block of the project, as normalizeProvenance gave it. A block missing here is unresolved. */
export type ProvenanceIndex = ReadonlyMap<string, Result<Provenance>>;
/**
 * One target of an item. on: openable, with its address. off-collection: the block was taken off the Collection;
 * the step keeps its lines and says so, nothing is opened. provenance-unresolved: the origin of the block is not
 * known, so no address can promise what will be shown.
 */
export type ReadingTarget = {
    status: "on";
    block: string;
    range: LineRange | null;
    position: number;
    address: BlockAddress;
} | {
    status: "off-collection" | "provenance-unresolved";
    block: string;
    range: LineRange | null;
    position: number;
    message: string;
};
/**
 * One element of the article. key: a member's gid ("all") or the step's occurrence (a tour); unique in the view.
 * group: for a step of an old tour, the shape of its targets (to be checked before its number is trusted).
 */
export interface ReadingItem {
    key: string;
    n: number;
    kind: "member" | "single" | "group";
    title: string;
    caption: string;
    note: string | null;
    step: StepAddress | null;
    group: GroupShape | null;
    targets: ReadingTarget[];
}
/** The tours a reader can choose for a Collection, in the order the picker shows them. */
export interface SourceChoice {
    source: ReadingSource;
    title: string;
    steps: number;
}
export type ReadingView = {
    state: "ready";
    ref: CollectionRef;
    source: ReadingSource;
    title: string;
    items: ReadingItem[];
} | {
    state: "empty";
    ref: CollectionRef;
    source: ReadingSource;
    message: string;
} | {
    state: "route-gone";
    ref: CollectionRef;
    source: ReadingSource;
    message: string;
} | {
    state: "error";
    ref: CollectionRef;
    source: ReadingSource;
    message: string;
} | {
    state: "loading";
    ref: CollectionRef;
    source: ReadingSource;
};
export declare const sourceKey: (s: ReadingSource) => string;
/** "All blocks", then the Collection's own tours, then the old routes it can read. */
export declare function sourcesOf(c: Collection): SourceChoice[];
export declare const loadingView: (ref: CollectionRef, source: ReadingSource) => ReadingView;
export declare const errorView: (ref: CollectionRef, source: ReadingSource, errors: readonly string[]) => ReadingView;
/**
 * The article for one source. "all": every member once, in the reading order, the whole block. A tour: only its
 * steps, repeats kept (the same block twice is two items). An old route's group stays one item with all its
 * targets. A tour that is not (or no longer) readable here is route-gone: never another article instead.
 */
export declare function projectReading(c: Collection, source: ReadingSource, prov: ProvenanceIndex): ReadingView;
/** The state a view hands its host: the visible item, its offset from the top of the panel, the order around it. */
export declare function captureState(view: ReadingView, key: string | null, offset: number): SequentialState;
/**
 * Where to put the reader. key null: the start of the source. why: what the reader is told when the place could
 * not be kept as it was.
 * - the same item is there (for an old route: with the same group under its number) → it, at the same offset;
 * - an old route's number now holds another group → the start of the route, with a message; never the other group;
 * - the item is gone → the nearest next one of the previous order that is still there, else the nearest previous,
 *   else the start. Numbers of an old route are not identities, so there it goes to the start.
 */
export interface Anchor {
    key: string | null;
    offset: number;
    why: string | null;
}
export declare function restoreAnchor(saved: SequentialState | null, view: ReadingView): Anchor;
