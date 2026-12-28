import type { CollectionRef, StepAddress } from "./collection.js";
import type { BlockAddress, LineRange, ReadingSource } from "./reading.js";
import type { ProvenanceIndex, ReadingView } from "./sequence.js";
import type { Side } from "./address.js";
/**
 * How the author wrote a link. refs: the block's list of links. inline: [[C3:10-12|text]] or [[C3]] in its text.
 * markup: data-ref="C3:10-12" written as page markup. see: [[see:C3]] or <i class="bid">C3</i>, a chip with no
 * arrow: it navigates, but it is not an edge (in no list, no arrow).
 */
export type LinkOrigin = "refs" | "inline" | "markup" | "see";
/**
 * One link as written, in document order of its block (refs and text as they come). from, to: full gids
 * ("C1", "ns/C1"). a, b: inclusive lines of the target, both or neither. label: the author's text; "" when the
 * author gave none (markup, a bare [[C3]], a see chip).
 */
export interface LinkInput {
    from: string;
    to: string;
    a?: number;
    b?: number;
    /** The side of a Diff block's lines ("base" or "head"); absent for one numbering. */
    side?: Side;
    label: string;
    origin: LinkOrigin;
}
export type LinkDirection = "out" | "in";
/**
 * One edge: the same source, the same full target gid and the same lines are one link, however many times the
 * author wrote it (refs and text). Different lines are different links. id is stable for the same edge:
 * "<from>→<to>" or "<from>→<to>:<a>-<b>".
 * labels: the distinct non-empty labels, in document order. origins: the distinct ways it was written.
 * navOnly: every writing of it was a see chip. The index keeps it so the chip resolves like any link (address,
 * expected origin, refusal), but it is in no list and no count, in either direction.
 */
export interface Link {
    id: string;
    from: string;
    to: string;
    range: LineRange | null;
    /** The side of a Diff block's lines; absent for one numbering. Part of the id: base 121 and head 121 are two links. */
    side?: Side;
    labels: string[];
    origins: LinkOrigin[];
    navOnly: boolean;
}
/**
 * The links of one Project, built once per catalog (not per card). outgoing[gid]: ids of links from that block in
 * document order, navOnly ones included (for the resolver). incoming[gid]: ids of links to that block, without
 * navOnly ones, in the order of their sources' blocks and then their document order. Lists shown to a reader
 * come from linksOf, which leaves navOnly links out.
 */
export interface LinkIndex {
    project: string;
    /** Every gid of the Project, in its order: how a missing end is told, and the order of backlinks. */
    blocks: readonly string[];
    links: Readonly<Record<string, Link>>;
    outgoing: Readonly<Record<string, readonly string[]>>;
    incoming: Readonly<Record<string, readonly string[]>>;
}
/**
 * Where the other end of a link stands for this reader. in-article: one of the blocks the current article (its
 * reading source) shows. in-collection: a member of the Collection that this article does not show.
 * off-collection: a block of the Project that is not in the Collection (shown with this status and why; never
 * added to the Collection, never switching it). missing: no such block in the Project (a block removed).
 * Without an article in the context, in-article is never given.
 */
export type LinkEndStatus = "in-article" | "in-collection" | "off-collection" | "missing";
/**
 * What a list needs to know about the reader's place. members: the gids of the Collection. articleBlocks: the
 * gids of the blocks the current article shows (its items' targets); omitted outside an article (Block View).
 */
export interface LinkContext {
    members: readonly string[];
    articleBlocks?: readonly string[];
}
/** The two folded lists of a card or a Block View, navOnly links left out of both (and of their counts). */
export interface LinkLists {
    outgoing: LinkItem[];
    incoming: LinkItem[];
}
/**
 * One entry of a block's list. other: the block at the other end (the target for out, the author for in).
 * lines: for out, the target's lines the link names; for in, the lines of THIS block the link is about.
 */
export interface LinkItem {
    link: Link;
    dir: LinkDirection;
    other: string;
    lines: LineRange | null;
    status: LinkEndStatus;
}
/** A place in the article that holds the target: an own step, an old group's target, or a member of "all". */
export interface StepCandidate {
    key: string;
    n: number;
    title: string;
    /** exact: the same lines; covers: the step shows every line of them (or the whole block). */
    match: "exact" | "covers";
    step: StepAddress | null;
    /** For a group step: the target's position in it. */
    position: number | null;
}
/**
 * What following one link gives. address: the block to show, its lines, and the origin expected now (fixed
 * when the address is made, checked with compareProvenance on open, Back, update and reload). For an incoming
 * link the address is the author's block (range null) and about holds the lines of the current block.
 * steps: where "To the step" can go in the current article, best first; go: the one to go to without asking
 * (one exact, or no exact and one that covers), else null and the reader picks from steps.
 * A refusal says why; nothing similar is offered instead.
 */
export type Resolution = {
    ok: true;
    target: string;
    address: BlockAddress;
    about: LineRange | null;
    status: Exclude<LinkEndStatus, "missing">;
    note: string | null;
    steps: StepCandidate[];
    go: StepCandidate | null;
} | {
    ok: false;
    target: string;
    reason: "missing-block" | "provenance-unresolved";
    message: string;
};
/** replace: a link followed inside a card takes the card's place (local Back). append: it opens below. */
export type PeekMode = "replace" | "append";
/** One look: what was followed and what it resolved to when it was opened. */
export interface PeekEntry {
    link: string;
    dir: LinkDirection;
    resolution: Resolution;
    /** The target is already open above in this chain: shown as a repeat, never expanded by itself. */
    cycle: {
        slot: string;
        index: number;
    } | null;
}
/**
 * One card. root: the article occurrence (item key) it hangs under, and for a group step the target position.
 * parent: the card it was opened from (null under the article item). path: the looks of this card, last shown;
 * in replace mode a new look is pushed here and Back pops it. child: the card opened below it in append mode.
 */
export interface PeekSlot {
    id: string;
    root: {
        key: string;
        position: number | null;
    };
    parent: string | null;
    path: PeekEntry[];
    child: string | null;
}
/**
 * The looks of one pane for one Collection and reading source. Flat: no card holds another; a chain is a list
 * of slots linked by parent/child. roots: the first card under each occurrence ("<key>" or "<key>#<position>").
 */
export interface PeekState {
    v: 1;
    ref: CollectionRef;
    source: ReadingSource;
    mode: PeekMode;
    slots: Record<string, PeekSlot>;
    roots: Record<string, string>;
    next: number;
}
/**
 * What the reader does. open: a link clicked under an article item (from null) or inside a card (from its slot
 * id); clicking the active link of that place again closes it; another link there replaces its tail.
 * close: this card and everything below it. back: the previous look of a card (replace mode).
 * mode: applies to the next link followed. reconcile: after the catalog, the Collection or the Tour changed
 * (idempotent): a vanished occurrence loses its own cards only; a look whose target vanished stays, marked.
 */
export type PeekAction = {
    kind: "open";
    root: {
        key: string;
        position: number | null;
    };
    from: string | null;
    link: string;
    dir: LinkDirection;
} | {
    kind: "close";
    slot: string;
} | {
    kind: "back";
    slot: string;
} | {
    kind: "mode";
    mode: PeekMode;
} | {
    kind: "reconcile";
};
/** The id of an edge: "<from>→<to>", "<from>→<to>:<a>-<b>", or for a Diff side "<from>→<to>:<side>:<a>-<b>". */
export declare const linkId: (from: string, to: string, range: LineRange | null, side?: Side | null) => string;
/**
 * The links of a Project from what its authors wrote (PageData.links), once per catalog. blocks: every gid of
 * the Project, in its order (the order of backlinks, and how a missing end is told). The input is not changed.
 */
export declare function buildLinkIndex(project: string, inputs: readonly LinkInput[], blocks: readonly string[]): LinkIndex;
/**
 * The two lists of one block: its outgoing links and its backlinks, see chips (navOnly) left out of both. Reads
 * only this block's entries of the index (and the sets of the context, built once per list given).
 */
export declare function linksOf(index: LinkIndex, gid: string, context: LinkContext): LinkLists;
/**
 * What resolving a link needs. ref: the Collection read now. members: its gids. provenance: the origin of every
 * block (as /api/collection gives it). view: the current article, when there is one (Block View has none): the
 * places for "To the step", and what counts as in-article.
 */
export interface ResolveContext {
    ref: CollectionRef;
    members: readonly string[];
    provenance: ProvenanceIndex;
    view?: ReadingView;
}
/**
 * Follow one link (dir "out": to its target; dir "in": back to its author). The address's expected origin is
 * fixed here, from the provenance given now. A missing block or an origin that did not resolve is refused with
 * why; nothing similar is offered. "To the step": the article's places that show the target: the same lines
 * first, then those that cover them (a whole-block member covers any lines); for an incoming link, places
 * showing the author's block whole. go: the one place to go to without asking, else null.
 */
export declare function resolveLink(index: LinkIndex, id: string, dir: LinkDirection, context: ResolveContext): Resolution;
/** What the reducer needs: the index and the reader's place (as for resolveLink). */
export interface PeekContext extends ResolveContext {
    index: LinkIndex;
}
/** No looks yet. The first mode is "append", as in the agreed dark mock-up. */
export declare function emptyPeek(ref: CollectionRef, source: ReadingSource, mode?: PeekMode): PeekState;
export declare const peekRootKey: (root: {
    key: string;
    position: number | null;
}) => string;
/**
 * The next state of a pane's looks. Pure: the state given is not changed.
 * open under an article item (from null): the same active link closes its card; another link replaces it.
 * open inside a card: replace mode pushes onto that card (its tail below goes); append mode opens the card
 * below, the same active link there closes it, another link replaces it and its tail.
 * close: the card and all below. back: the card's previous look (its tail below goes).
 * mode: from the next link. reconcile: see PeekAction.
 */
export declare function reducePeek(state: PeekState, action: PeekAction, context: PeekContext): PeekState;
/**
 * Read a kept PeekState back. Anything damaged, of another version, or inconsistent (a root or a parent that
 * points nowhere, a chain that loops) gives null, so the pane opens with no looks; it never throws.
 */
export declare function parsePeekState(raw: unknown): PeekState | null;
