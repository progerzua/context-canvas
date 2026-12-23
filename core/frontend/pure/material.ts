// Material view contract for the compact article and the full-pane Block View.
// Types only. The host runs compareProvenance before mount and passes either
// ready material or an unavailable status. No second provenance rule lives here.
// The container is a type parameter so this file stays in the DOM-free pure
// program. The implementation binds that parameter to Element.
// BlockAddress is declared in core/state/reading.ts and imported from its dist,
// the same way pure/types.ts imports commands.
import type { LinkLists } from "../../state/dist/links.js";
import type { BlockAddress } from "../../state/dist/reading.js";

export type MaterialMode = "compact" | "full";

/** Why the host refused to show the addressed material. The view must not substitute another target. */
export type MaterialUnavailableReason =
  | "revision-changed"
  | "incomplete-range"
  | "unavailable-address"
  | "no-git";

export interface MaterialLine {
  /** Original line number. Copying the text omits this number. */
  n: number;
  text: string;
}

/** A contiguous run of lines. A gap from the previous segment's end is a break. */
export interface MaterialSegment {
  start: number;
  lines: readonly MaterialLine[];
}

export interface MaterialLines {
  status: "ready";
  kind: "lines";
  path: string;
  /**
   * Full 40-hex SHA of the shown code, or null when this text has no Git.
   * Never the display stamp. Null is a successful reading, not an error.
   */
  revision: string | null;
  segments: readonly MaterialSegment[];
  /** Inclusive highlight. Null means the whole block. */
  range: { readonly a: number; readonly b: number } | null;
}

/** Explanation or comment HTML the host already shows inline, like Canvas. Active agent HTML inside that fragment is the server's sandboxed iframe. */
export interface MaterialHtml {
  status: "ready";
  kind: "html";
  html: string;
  title: string | null;
}

/**
 * Unavailability the host decided before mount.
 * `no-git` means the address expected a Git SHA and the shown text has none.
 * A text that was never Git is MaterialLines with revision null, not `no-git`.
 */
export interface MaterialUnavailable {
  status: "unavailable";
  reason: MaterialUnavailableReason;
  message: string;
}

/** The host has not got the material yet. The view shows a placeholder of stable size and waits for update. */
export interface MaterialLoading {
  status: "loading";
}

export type MaterialPayload = MaterialLines | MaterialHtml | MaterialUnavailable | MaterialLoading;

export type MaterialNavigate = (address: BlockAddress) => void;

export interface MaterialHandle {
  /**
   * Replace what this mount shows. The container stays the one passed to mount.
   * Arguments match mount after the container.
   */
  update(
    address: BlockAddress,
    payload: MaterialPayload,
    mode: MaterialMode,
    onNavigate: MaterialNavigate,
    /** The folded lists. Omit to keep the lists already shown; null clears them. */
    lists?: LinkLists | null,
  ): void;
  /** Release listeners and nodes. A second call is a no-op. */
  dispose(): void;
}

export type MountMaterial = <Container extends object>(
  container: Container,
  address: BlockAddress,
  payload: MaterialPayload,
  mode: MaterialMode,
  onNavigate: MaterialNavigate,
  /** Folded incoming and outgoing lists. Omitted or null: the block shows no list. */
  lists?: LinkLists | null,
) => MaterialHandle;
