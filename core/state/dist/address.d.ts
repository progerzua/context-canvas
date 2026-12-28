/** A gid: "C3", or "ns/C3" for a block of another namespace. */
export type Gid = string;
export type Side = "base" | "head";
export interface WholeReference {
    kind: "whole";
    block: Gid;
}
/** Lines of a code or text block: one numbering. 1 ≤ a ≤ b once validated against the block. */
export interface LinesReference {
    kind: "lines";
    block: Gid;
    a: number;
    b: number;
}
/** Lines of one side of a Diff block: base and head are numbered apart, a ≤ b on that side. */
export interface SideLinesReference {
    kind: "side-lines";
    block: Gid;
    side: Side;
    a: number;
    b: number;
}
/** A whole block or lines of one numbering (Code, Text): what canvas-review/1 can say. */
export type BlockReference = WholeReference | LinesReference;
/** Every address the core knows, the side-aware one of a Diff block included. */
export type AnyReference = BlockReference | SideLinesReference;
/**
 * How a kind of block numbers its lines. none: no lines (explain, comment). lines: one numbering (code, text).
 * sides: base and head numberings, each line address names its side.
 */
export type LineModel = "none" | "lines" | "sides";
/** The addresses a block with that line model accepts: a line without a side cannot even be typed for "sides". */
export type ReferenceFor<M extends LineModel> = M extends "lines" ? WholeReference | LinesReference : M extends "sides" ? WholeReference | SideLinesReference : WholeReference;
/** Pieces of the grammar, for the few readers that must find addresses inside markup. */
export declare const NS_SRC = "[a-z][a-z0-9_-]*";
export declare const ID_SRC = "[A-Z]\\d+";
export declare const GID_SRC = "(?:[a-z][a-z0-9_-]*\\/)?[A-Z]\\d+";
/** A line suffix as written after the id: ":10", ":10-12", ":base:10", ":head:10-12" (digits as written). */
export declare const LINES_SRC = ":(?:(?:base|head):)?\\d+(?:-\\d+)?";
/**
 * An address as written, before any check of its range: the old { block, ns?, a?, b? } shape that the build and
 * its callers have always used (a reversed range still reads; the caller reports it). Null when it is no address.
 * The text is trimmed first, as the description reader always did.
 */
export interface WrittenReference {
    block: Gid;
    ns?: string;
    side?: Side;
    a?: number;
    b?: number;
}
export declare function readReference(text: unknown): WrittenReference | null;
/** Like readReference, but the text must be the address exactly, with nothing around it (markup attribute values). */
export declare function readExactReference(text: string): WrittenReference | null;
export type ParseError = "syntax" | "reversed";
export type Parsed = {
    ok: true;
    ref: AnyReference;
} | {
    ok: false;
    error: ParseError;
};
/** A written address as the model: whole, lines or side-lines, with a ≤ b. */
export declare function parseReference(text: unknown): Parsed;
/** The model of a written address (readReference's shape, or a tour tuple), with a ≤ b. */
export declare function fromWritten(w: WrittenReference): Parsed;
/** The canonical text of an address: "C3", "C3:10", "C3:10-12", "D1:base:121", "ns/C3:…". Equal addresses, equal text. */
export declare function formatReference(ref: AnyReference): string;
/** The canonical text of an address written in the old shape (a, b both or neither; side when it has one). */
export declare function formatWritten(w: {
    block: Gid;
    side?: Side | undefined;
    a?: number | undefined;
    b?: number | undefined;
}): string;
/** The model of an address in the old shape, whatever its range order (the checks that report order come first). */
export declare function asReference(w: {
    block: Gid;
    side?: Side | undefined;
    a?: number | undefined;
    b?: number | undefined;
}): AnyReference;
/** The namespace of a gid ("" for the project's own blocks), and its local id. */
export declare function splitGid(gid: Gid): {
    ns: string;
    id: string;
};
/** A local address of a namespace's review as the project sees it: "C1:8" in "money" → "money/C1:8". */
export declare function qualify<R extends AnyReference>(ref: R, ns: string): R;
/** A range in an edge id: always "a-b", one line as "13-13"; a Diff side before it, "base:121-121" (linkId). */
export declare const rangeKey: (r: {
    a: number;
    b: number;
    side?: Side | null | undefined;
}) => string;
/** A range as a reader sees it on a chip or an arrow end: "8" or "8–9". */
export declare const rangeLabel: (r: {
    a: number;
    b: number;
}) => string;
/** A focus entry as a description may write it: an address string, or the prototype's ["C3", 10, 12]. */
export declare function readFocus(entry: unknown): WrittenReference | null;
/** A focus entry as the page data carries it: a gid for a whole block, [gid, a, b] for lines, [gid, side, a, b] for Diff lines. */
export type FocusEntry = string | [string, number, number] | [string, Side, number, number];
export declare function toFocusEntry(ref: Pick<WrittenReference, "block" | "side" | "a" | "b">): FocusEntry;
/** The page data's focus entry back as an address (the data is already checked; nothing is parsed). */
export declare function fromFocusEntry(entry: FocusEntry): AnyReference;
/**
 * One mark found in a body, in the order of the text. inline: [[…]] (label: the text after "|", undefined when
 * none). see: [[see:…]]. markup: data-ref="…" written as page markup. bid: <i class="bid">…</i>. text: what names
 * the target, as written (not trimmed).
 */
export interface Mark {
    at: number;
    form: "inline" | "see" | "markup" | "bid";
    text: string;
    label?: string;
}
export declare function scanMarks(body: string): Mark[];
/** Replace every [[…]] mark of a body: see is true for [[see:…]], label is the text after "|" (undefined: none). */
export declare function replaceInlineMarks(body: string, f: (text: string, see: boolean, label: string | undefined) => string): string;
/** The values of data-ref="…" attributes of a page body, in order, as written (the anchors arrows start from). */
export declare function markupRefs(html: string): {
    at: number;
    text: string;
}[];
/**
 * The page markup of a namespace's review as the project shows it: local data-ref values and bid chips get the
 * namespace, and so does the label of a ref chip ("C1 · 8" → "money/C1 · 8"). Addresses already namespaced, and
 * values that are not exactly a local address, stay as they are.
 */
export declare function qualifyMarkup(html: string, ns: string): string;
/**
 * Why an address does not fit the block it names, or null when it fits. no-lines: lines of a block without lines.
 * needs-side: a line of a side-aware block without its side. unexpected-side: a side on a block with one numbering.
 */
export type FitError = "no-lines" | "needs-side" | "unexpected-side";
export declare function checkFor(ref: AnyReference, model: LineModel): FitError | null;
/** Narrow an address to the ones a line model accepts (the type-level form of checkFor). */
export declare function fitFor<M extends LineModel>(ref: AnyReference, model: M): ReferenceFor<M> | null;
/**
 * The key of one visible row target: a block, a side (null for one numbering) and a line. The future index
 * (gid, side, n) → row of a side-aware block is keyed by this; a context row of a diff has two keys.
 */
export declare function lineKey(block: Gid, side: Side | null, n: number): string;
