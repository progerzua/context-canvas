// Shared pure frontend domain types. Reuses CanvasState, Command, Placement, Pos, Result from core/state.
import type { CanvasState, Command, Placement, Pos, Result } from "../../state/dist/commands.js";
import type { LinkInput } from "../../state/dist/links.js";
import type { FocusEntry } from "../../state/dist/address.js";
import type { Provenance } from "../../state/dist/reading.js";
import type { DiffChange, DiffSide, DiffStatus, Side, TokenLine } from "../../state/dist/diff.js";
import type { MaterialUnavailableReason } from "./material.js";
import type { Rect, Size, View } from "./geometry.js";

export type { CanvasState, Command, Placement, Pos, Rect, Result, Size, View };

export interface CodeLine {
  n: number;
  text: string;
  added?: boolean;
  /** Highlighting of this line (core/state/diff.ts token contract). Absent: plain text. */
  tokens?: TokenLine;
}

export interface CodeSegment {
  start: number;
  label?: string;
  lines: CodeLine[];
}

export interface BlockBase {
  id: string;
  group?: string;
  width?: "wide" | number;
  html?: string;
  ns?: string;
  local?: string;
  /** Origin of the shown material. Null when it could not be resolved. Never the display stamp. */
  provenance: Provenance | null;
  /**
   * Set when the block's source did not resolve. The host shows this instead of inventing a
   * no-git reading from a null provenance. Absent on a block that resolved.
   */
  unavailable?: { reason: MaterialUnavailableReason; message: string };
}

export interface CodeBlockData extends BlockBase {
  kind: "code";
  variant?: "text";
  title?: string;
  path: string;
  lang: string;
  /** True when Node already tokenized this block (absent line.tokens means plain, not legacy fallback). */
  highlighted?: true;
  note?: string;
  stamp?: string;
  segments: CodeSegment[];
}

export interface CommentBlockData extends BlockBase {
  kind: "comment";
  author: string;
  label?: string;
  badge?: string;
  html: string;
}

export interface ExplainBlockData extends BlockBase {
  kind: "explain";
  title?: string;
  meta?: string;
  html: string;
}

/** One row of a Diff block on the page: the normalized row (core/state/diff.ts DiffRow) and its highlighting. */
export interface DiffRowData {
  rowId: string;
  base: number | null;
  head: number | null;
  text: string;
  change: DiffChange;
  tokens?: TokenLine;
}

export interface DiffHunkData {
  baseStart: number;
  baseLines: number;
  headStart: number;
  headLines: number;
  rows: DiffRowData[];
}

/**
 * A Diff block (canvas-review/1.1): the change of one pair of files, unified, two numberings. A row is drawn with
 * data-row="<rowId>"; a line address (gid, side, n) finds its row through the rows' base/head numbers (never
 * data-line). origin "frozen": hunks supplied by the description, shown as given, not verified.
 */
export interface DiffBlockData extends BlockBase {
  kind: "diff";
  title?: string;
  lang: string;
  note?: string;
  status: DiffStatus;
  origin: "git" | "frozen";
  base: DiffSide | null;
  head: DiffSide | null;
  hunks: DiffHunkData[];
}

export type BlockData = CodeBlockData | DiffBlockData | CommentBlockData | ExplainBlockData;

export interface AuthorData {
  key: string;
  name: string;
  legend?: string | null;
  light: string;
  dark: string;
}

export interface GroupData {
  key?: string;
  title?: string;
  place?: "auto" | "row" | "column" | "left" | "right";
}

export interface ArrangeNear {
  id: string;
  block: string;
  a?: number;
  b?: number;
}

export interface ArrangeData {
  rows: string[][];
  columns: string[][];
  near: ArrangeNear[];
}

/** A gid for a whole block, [gid, a, b] for lines, or [gid, side, a, b] for a Diff side. */
export type TourFocusEntry = FocusEntry | [string, Side, number, number];

export interface TourStepData {
  title: string;
  caption: string;
  note?: string;
  focus: TourFocusEntry[];
}

export interface TourData {
  id: string;
  title: string;
  steps: TourStepData[];
}

export interface ProjectPlacementDesc {
  block: string;
  x?: number;
  y?: number;
}

export interface ProjectCanvasDesc {
  id: string;
  title: string;
  placements: ProjectPlacementDesc[];
}

export interface PageData {
  review: { id: string; title: string; storageKey: string };
  project?: { id: string; title: string; canvases: ProjectCanvasDesc[] };
  commitLine: string;
  head: string;
  authors: AuthorData[];
  groups: Record<string, GroupData>;
  blocks: BlockData[];
  /** Links as written, in document order. See chips are here with origin "see"; the folded lists leave them out. */
  links: LinkInput[];
  tours: TourData[];
  layout: Record<string, Pos> | null;
  arrange: ArrangeData | null;
}

/**
 * One arrow of the page. ref: the data-ref of the chip it starts from, as written: the identity of that chip (its
 * position, the way back to it). key: the canonical address the arrow names (core/state/address.ts): how it meets its
 * link, the tags on the target lines and every chip naming the same address.
 */
export interface LineTargetRef {
  from: string;
  author: string;
  ref: string;
  key: string;
  block: string;
  whole?: false;
  side?: Side;
  a: number;
  b: number;
}

export interface WholeTargetRef {
  from: string;
  author: string;
  ref: string;
  key: string;
  block: string;
  whole: true;
}

export type TargetRef = LineTargetRef | WholeTargetRef;

export interface LineBox {
  top: number;
  h: number;
}

/** Measured DOM dimensions of a block (pure value object produced by measure.ts). */
export interface BlockMeasure {
  w: number;
  h: number;
  lines?: Readonly<Record<number, LineBox>>;
  /** Measured Diff lines keyed by `${side}:${n}` so base and head numbers stay separate. */
  sideLines?: Readonly<Record<string, LineBox>>;
  /** Map from data-ref string to vertical centre of the ref chip relative to the block top. */
  chips?: Readonly<Record<string, number>>;
}

export type ArrowSide = "comment" | "code";

export type ArrowEnd =
  | { kind: "comment"; from: string; ref: string; author: string }
  | { kind: "block"; block: string; author: string }
  | { kind: "code"; block: string; side?: Side; a: number; b: number; author: string };

export interface PinData {
  id?: string;
  n: number;
  x: number;
  y: number;
  note: string;
}
