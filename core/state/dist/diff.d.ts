import type { AnyReference, FitError, LineModel, Side } from "./address.js";
export type { Side };
/** One side of a frozen pair. sha: a full commit SHA if the author knows it (supplied, not verified). */
export interface DiffSideInput {
    path: string;
    sha?: string;
    /** The file mode as Git writes it ("100644", "100755"), when the author knows it. */
    mode?: string;
    /** The last line of this side has no newline at the end. */
    noNewlineAtEnd?: boolean;
}
/** One row of a frozen hunk. text: the line without its "+", "-" or " " and without "\n"; a CRLF line keeps "\r". */
export interface DiffRowInput {
    base: number | null;
    head: number | null;
    text: string;
}
/**
 * One frozen hunk, numbered as Git numbers it: baseStart..baseStart+baseLines-1 on base, the same on head. A side
 * with no lines in the hunk (baseLines 0) gives the line after which the other side's lines go, 0 at the start of
 * the file (Git's convention). Rows in order; each side's numbers run on without a gap.
 */
export interface DiffHunkInput {
    baseStart: number;
    baseLines: number;
    headStart: number;
    headLines: number;
    rows: DiffRowInput[];
}
/** Show only the hunks that meet these lines of a side (whole hunks; no neighbour stands in for a missing line). */
export interface DiffSelect {
    side: Side;
    from: number;
    to: number;
}
/** Fields every Diff block accepts. */
export interface DiffBlockInputCommon {
    id: string;
    kind: "diff";
    title?: string;
    /** The language of both sides; else guessed from the path. */
    lang?: string;
    note?: string;
    group?: string;
    width?: "wide" | number;
    refs?: (string | [string, string?])[];
    select?: DiffSelect[];
}
/** Frozen: the hunks are in the description; no Git is read. A missing side (a new or a deleted file) is null. */
export interface FrozenDiffInput extends DiffBlockInputCommon {
    base: DiffSideInput | null;
    head: DiffSideInput | null;
    hunks: DiffHunkInput[];
}
/**
 * Git: the change base..head of a source (sources[name] with repo, base and head), for one pair of paths. path: the
 * same path on both sides; paths: a rename (exactly one of the two). context: lines of context around each change,
 * 3 by default, 0 allowed. source: optional when the description has one source (or one named main).
 */
export interface GitDiffInput extends DiffBlockInputCommon {
    source?: string;
    path?: string;
    paths?: {
        base: string;
        head: string;
    };
    context?: number;
}
export type DiffBlockInput = FrozenDiffInput | GitDiffInput;
/**
 * add: no base side. delete: no head side. modify: same path. rename: other path (with or without line changes).
 * mode: only the file mode changed (no hunks). A pure rename has no hunks either. A binary change, or a pair
 * without any textual change, is a build error: no rows are invented.
 */
export type DiffStatus = "add" | "delete" | "modify" | "rename" | "mode";
/** One side of the normalized pair. sha: confirmed by git (origin "git") or as supplied (origin "frozen"), or null. */
export interface DiffSide {
    path: string;
    sha: string | null;
    mode: string | null;
    noNewlineAtEnd: boolean;
}
/** context: on both sides. del: base only (removed). add: head only (added). */
export type DiffChange = "context" | "del" | "add";
/**
 * One row of the normalized model. rowId names the row within its block, whatever the selection or the context size:
 * "b122.h124" for context, "b121" for a removed line, "h121" for an added one. Each (side, number) is in one row.
 */
export interface DiffRow {
    rowId: string;
    base: number | null;
    head: number | null;
    text: string;
    change: DiffChange;
}
export interface DiffHunk {
    baseStart: number;
    baseLines: number;
    headStart: number;
    headLines: number;
    rows: DiffRow[];
}
/** origin: "git" when the hunks come from git diff of confirmed SHAs; "frozen" when the description supplies them. */
export interface DiffModel {
    status: DiffStatus;
    origin: "git" | "frozen";
    base: DiffSide | null;
    head: DiffSide | null;
    hunks: DiffHunk[];
}
/** The rowId of a row from its numbers (the one place that writes it). */
export declare function rowIdOf(base: number | null, head: number | null): string;
/** The change of a row from its numbers. */
export declare function changeOf(base: number | null, head: number | null): DiffChange;
/**
 * One address of a visible row: a side and a number for a Diff row, side null and a number for a Code or Text line.
 * A context row of a Diff has two addresses and one rowId. The index (gid, side, n) → rowId is keyed by lineKey of
 * core/state/address.ts.
 */
export interface RowAddress {
    side: Side | null;
    n: number;
}
/** change "plain": a Code or Text line; "added": a Code line the change base..head added (the beta.3 mark). */
export interface VisibleRow {
    rowId: string;
    addresses: RowAddress[];
    text: string;
    change: DiffChange | "plain" | "added";
}
/**
 * The classes a token may carry. Anything else is drawn as plain text. "" is plain text (no span). The page writes
 * <span class="t-<cls>"> around the escaped text of a token; never markup from the highlighter.
 */
export declare const TOKEN_CLASSES: readonly ["", "kw", "str", "com", "num", "fn", "cls", "bi", "self", "dec", "h", "tick", "tag", "attr", "var"];
export type TokenClass = (typeof TOKEN_CLASSES)[number];
/** One token of one row: a class and a piece of the row's text. */
export type Token = readonly [cls: TokenClass, text: string];
/**
 * The tokens of one row. The text is the truth: the texts of the tokens joined are exactly the row's text, "\r" of a
 * CRLF line included. A row without tokens (unknown language, too long a line, a highlighter failure) is plain text.
 */
export type TokenLine = readonly Token[];
/** Whether tokens are a faithful split of a text into allowed classes (what the page may trust). */
export declare function tokensFit(tokens: readonly (readonly [string, string])[], text: string): tokens is TokenLine;
/** A problem with a Diff block: where (relative to the block, "" for the block itself) and what, in plain words. */
export interface DiffProblem {
    where: string;
    message: string;
}
/**
 * A pair as an input gives it, before checks: the sides (null when missing) and the hunks as numbered by Git. The
 * Git adapter fills this from git diff; a frozen block from its own fields. Both go through normalizeDiff.
 */
export interface DiffPairInput {
    origin: "git" | "frozen";
    base: DiffSideInput | null;
    head: DiffSideInput | null;
    hunks: unknown;
}
/**
 * Check a pair and give its normalized model, or every problem found. Rules (both inputs): each hunk's counts match
 * its rows; each side's numbers run on from its start without a gap; hunks are in order and do not overlap; numbers
 * are ≥ 1 and every row has at least one; no (side, number) twice; a missing side has no numbers. select keeps the
 * whole hunks that meet the given lines of a side, each once, in order; a selection that meets no hunk is a problem
 * (no neighbour stands in). Statuses: add, delete, rename (other path), mode (only the mode changed), modify.
 * A pair with no hunks and no change of path or mode is a problem: there is nothing to show.
 */
export declare function normalizeDiff(pair: DiffPairInput, select?: unknown): {
    model: DiffModel | null;
    problems: DiffProblem[];
};
/** The rows of a Code or Text block: one per shown line, rowId "n<line>", address (null, line). */
export declare function rowsOfLines(segments: readonly {
    lines: readonly {
        n: number;
        text: string;
        added?: boolean;
    }[];
}[]): VisibleRow[];
/** The rows of a Diff block, hunk after hunk: a context row has two addresses, base and head. */
export declare function rowsOfDiff(model: Pick<DiffModel, "hunks">): VisibleRow[];
/** The index of a block's visible rows: (side, n) → rowId by lineKey, and each row's place in the block. */
export interface RowIndex {
    block: string;
    model: LineModel;
    rows: ReadonlyMap<string, string>;
    order: ReadonlyMap<string, number>;
}
export declare function indexRows(block: string, model: LineModel, rows: readonly VisibleRow[]): RowIndex;
/**
 * The rows an address names in a block, in the block's order, or why not. Every number of the range must be shown
 * on its side (no gap is bridged, no neighbour stands in). A whole block names no particular row. A context row named
 * by base and by head is one row; base 121–122 skips the head lines added between them.
 */
export type Resolution = {
    ok: true;
    rows: string[];
} | {
    ok: false;
    reason: FitError;
} | {
    ok: false;
    reason: "missing";
    missing: number[];
};
export declare function resolveRange(ref: AnyReference, index: RowIndex): Resolution;
/**
 * How many lines of each side lie between two shown hunks, for the label of the gap. Git numbers a side with no lines
 * in a hunk by the line it comes after, so a side's last shown line is start + lines - 1, or start when it has none;
 * and the next hunk begins after line start - 1, or after start when it has none on that side.
 */
export declare function skippedBetween(prev: {
    baseStart: number;
    baseLines: number;
    headStart: number;
    headLines: number;
}, next: {
    baseStart: number;
    baseLines: number;
    headStart: number;
    headLines: number;
}): {
    base: number;
    head: number;
};
/** The numbers a block shows on a side (null: one numbering), as runs "118–124, 130": for messages. */
export declare function shownRuns(rows: readonly VisibleRow[], side: Side | null): string;
