// The Diff block: the change of one pair of files, as an author gives it (frozen hunks, or a Git source and a path)
// and as the core works with it (one normalized model for both inputs). Pure: no git, no DOM, no npm types.
//
// This file holds the shared contract of beta.4 (types, the visible row, the token contract). The normalizer,
// the selection of hunks, the row index and the range resolver come in later commits next to these types.
//
// Numbers are 1-based line numbers of each side. A row has a base number, a head number, or both:
//   both          context: the same line on both sides (base 122 is head 124)
//   base only     a line the change removes
//   head only     a line the change adds
// A replacement is a removal and an addition: two rows, two addresses (D1:base:121, D1:head:121).
import type { Side } from "./address.js";

export type { Side };

// ---------- input: what review.json says (canvas-review/1.1) ----------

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
  paths?: { base: string; head: string };
  context?: number;
}

export type DiffBlockInput = FrozenDiffInput | GitDiffInput;

// ---------- the normalized model: the same for both inputs ----------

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
export function rowIdOf(base: number | null, head: number | null): string {
  if (base !== null && head !== null) return `b${base}.h${head}`;
  if (base !== null) return `b${base}`;
  if (head !== null) return `h${head}`;
  throw new RangeError("a diff row needs a base or a head number");
}

/** The change of a row from its numbers. */
export function changeOf(base: number | null, head: number | null): DiffChange {
  return base !== null && head !== null ? "context" : base !== null ? "del" : "add";
}

// ---------- the visible row: one shape for Code, Text and Diff, before drawing ----------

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

// ---------- tokens: what the highlighter gives the page ----------

/**
 * The classes a token may carry. Anything else is drawn as plain text. "" is plain text (no span). The page writes
 * <span class="t-<cls>"> around the escaped text of a token; never markup from the highlighter.
 */
export const TOKEN_CLASSES = ["", "kw", "str", "com", "num", "fn", "cls", "bi", "self", "dec", "h", "tick", "tag", "attr", "var"] as const;
export type TokenClass = (typeof TOKEN_CLASSES)[number];

/** One token of one row: a class and a piece of the row's text. */
export type Token = readonly [cls: TokenClass, text: string];

/**
 * The tokens of one row. The text is the truth: the texts of the tokens joined are exactly the row's text, "\r" of a
 * CRLF line included. A row without tokens (unknown language, too long a line, a highlighter failure) is plain text.
 */
export type TokenLine = readonly Token[];

/** Whether tokens are a faithful split of a text into allowed classes (what the page may trust). */
export function tokensFit(tokens: readonly (readonly [string, string])[], text: string): tokens is TokenLine {
  let joined = "";
  for (const t of tokens) {
    if (!Array.isArray(t) || t.length !== 2 || typeof t[1] !== "string" || !(TOKEN_CLASSES as readonly string[]).includes(t[0])) return false;
    joined += t[1];
  }
  return joined === text;
}
