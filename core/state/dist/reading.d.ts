import type { CollectionRef, StepAddress } from "./collection.js";
export type { CollectionRef, StepAddress } from "./collection.js";
/**
 * Where a block's material comes from. namespace: "" for the project's own blocks, else the import's name.
 * sourceId: the source's name in its description; null for text written into the description (inline content,
 * an explanation, a comment). sha: the full 40-hex commit for a git source; null for a folder or inline text,
 * where no revision is checked.
 */
export interface Provenance {
    namespace: string;
    sourceId: string | null;
    path: string;
    sha: string | null;
}
/** What normalizeProvenance needs: a block of a loaded project and, for git, the commit its head resolved to. */
export interface ProvenanceInput {
    /** "" for the project's own blocks. */
    ns: string;
    /** The block's origin as core/lib/describe.mjs gives it (git, dir, inline) or undefined (explain, comment). */
    origin: unknown;
    /**
     * The full SHA the git source's head resolved to (git rev-parse), for a model loaded without reading code.
     * Omitted: the origin's own sha, as core/lib/source.mjs resolveModel confirms it. Ignored for other origins.
     */
    headSha?: string | null;
}
export type Result<T> = {
    ok: true;
    value: T;
} | {
    ok: false;
    errors: string[];
};
export declare const SHA_RE: RegExp;
/**
 * The one origin of a block. A git block needs its head's full SHA: without it the result is an error, never a
 * guessed or shortened revision. A folder or inline block has sha null.
 */
export declare function normalizeProvenance(input: ProvenanceInput): Result<Provenance>;
/** Why shown material is not what an address expects. */
export type ProvenanceMismatch = "namespace" | "source" | "path" | "revision";
/**
 * Compare the origin an address expects with the origin of the material shown now (on open, Back and reload).
 * A revision is compared only when the address expects one (git); then the shown material must have the same
 * full SHA. The display stamp plays no part.
 */
export declare function compareProvenance(expected: Provenance, actual: Provenance): {
    ok: true;
} | {
    ok: false;
    reason: ProvenanceMismatch;
};
export interface LineRange {
    a: number;
    b: number;
}
/**
 * One block of a Collection as a reader points at it: the block (its full gid, namespace included), the lines
 * (inclusive) or null for the whole block, and the origin expected when the address was made.
 * expected is required: text without git is a Provenance with sha null, never a missing one. When the origin of
 * a target cannot be resolved (normalizeProvenance gives ok: false), no address is made for it: the target shows
 * why and offers no "open beside"; its step stays readable.
 * step: the step the reader came from. target: for a step of an old tour (a group), the target's position in the
 * step's targets (0-based), which tells apart two targets of one step; absent for an own tour's single step.
 */
export interface BlockAddress extends CollectionRef {
    block: string;
    range: LineRange | null;
    step?: StepAddress;
    target?: number;
    expected: Provenance;
}
/** What a Sequential view reads: every member once, or one tour (an own tour id, or "ns/tour" for an old one). */
export type ReadingSource = {
    kind: "all";
} | {
    kind: "tour";
    tour: string;
};
/** The targets of an old group step, in order: what its position meant when the state was saved. */
export interface GroupShape {
    targets: {
        block: string;
        range: LineRange | null;
    }[];
}
/**
 * What a Sequential view gives its host to come back after a remount or a reload. Kept by the host per pane,
 * project, collection and view (and, for the article, per reading source).
 * key: the visible element — a member's gid for "all", a step's occurrence for a tour; null at the top.
 * offset: the element's distance from the top of the panel, in CSS pixels.
 * order: the keys in reading order when saved, to find the nearest neighbour if the element is gone.
 * group: for an old tour, the shape of the step at key; a different group under the same number is not it.
 */
export interface SequentialState {
    v: 1;
    ref: CollectionRef;
    source: ReadingSource;
    key: string | null;
    offset: number;
    order: string[];
    group: GroupShape | null;
}
/**
 * Read a saved state back (the host keeps it as opaque JSON). Anything damaged or of another version gives null, so the view opens at the top
 * instead of failing; it never throws.
 */
export declare function parseSequentialState(raw: unknown): SequentialState | null;
/** Two group shapes are the same group: the same targets, in the same order, with the same lines. */
export declare function sameGroup(x: GroupShape, y: GroupShape): boolean;
