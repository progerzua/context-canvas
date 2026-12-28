// The arrows of a page: which link of the page data starts at which chip. Pure: no DOM.
//
// An arrow is a link (PageData.links, read once by the build through core/state/address.ts) that has a chip to start
// from: a data-ref attribute in its block's markup. The link gives the address; the chip gives the anchor. A link with
// no chip draws nothing (a data-ref inside a Markdown code example is escaped text, not a chip), and so does a chip
// that no link names: when the page data has links, they are the only source of arrows.
//
// Page data built before links were carried has no "links": then the address is read from the chip itself
// (parseTargets, the legacy reading), so old pages still draw every arrow they drew.
import type { BlockData, TargetRef } from "./types.js";
import type { LinkInput } from "../../state/dist/links.js";
import { formatWritten, markupRefs, readReference } from "../../state/dist/address.js";
import { parseTargets } from "./highlight.js";

type Block = Pick<BlockData, "id" | "kind" | "html">;

const authorOf = (b: Block): string =>
  "author" in b && typeof (b as { author?: unknown }).author === "string"
    ? (b as { author: string }).author
    : b.kind === "code" || b.kind === "diff" ? "code" : "explain";

export interface LinkedTargets {
  targets: TargetRef[];
  /** Chips whose address no link of the block has: they draw no arrow (0 on a page the build made). */
  unlinkedChips: number;
  /** Links (see chips aside) with no chip to start from: they draw no arrow. */
  chiplessLinks: number;
}

/**
 * The arrows from the page data's links. Order, as the page always drew them (it numbers the wires): block by block;
 * in a block, the line targets and then the whole-block targets, each in the order of the chips in its markup.
 * A chip is read like any written address (" C3:10", "C3:10-10" and "C3:010" name C3:10). ref: the chip's data-ref as
 * written, so each arrow keeps its own chip; key: the canonical address, for the link, the tags and the marks.
 */
export function targetsFromLinks(blocks: readonly Block[], links: readonly LinkInput[]): LinkedTargets {
  const open = new Map<string, Map<string, LinkInput[]>>();
  let chiplessLinks = 0;
  for (const l of links) {
    if (l.origin === "see") continue;
    chiplessLinks++;
    let byKey = open.get(l.from);
    if (!byKey) open.set(l.from, (byKey = new Map()));
    const key = formatWritten({ block: l.to, side: l.side, a: l.a, b: l.b });
    const list = byKey.get(key);
    if (list) list.push(l);
    else byKey.set(key, [l]);
  }
  const targets: TargetRef[] = [];
  let unlinkedChips = 0;
  for (const b of blocks) {
    if (!b.html) continue;
    const author = authorOf(b);
    const lines: TargetRef[] = [], wholes: TargetRef[] = [];
    for (const chip of markupRefs(b.html)) {
      const w = readReference(chip.text);
      if (!w) continue;
      const key = formatWritten(w);
      const link = open.get(b.id)?.get(key)?.shift();
      if (!link) { unlinkedChips++; continue; }
      chiplessLinks--;
      if (link.a !== undefined && link.b !== undefined) {
        lines.push({
          from: b.id, author, ref: chip.text, key, block: link.to,
          ...(link.side ? { side: link.side } : {}),
          a: link.a, b: link.b,
        });
      } else {
        wholes.push({ from: b.id, author, ref: chip.text, key, block: link.to, whole: true });
      }
    }
    targets.push(...lines, ...wholes);
  }
  return { targets, unlinkedChips, chiplessLinks };
}

/** The arrows of a page: from its links when the page data has them, else read from the chips (older page data). */
export function targetsOf(data: { blocks: readonly Block[]; links?: unknown }): TargetRef[] {
  return Array.isArray(data.links) ? targetsFromLinks(data.blocks, data.links as LinkInput[]).targets : parseTargets(data.blocks);
}

/**
 * The tag an arrow leaves on its first target line. data-ref is its chip's text as written, like the chip itself: a
 * click on the tag finds the arrow it belongs to, even when two chips write one address ("C1:2-2", "C1:2").
 */
export function tagMarkup(t: TargetRef): string {
  return `<span class="tag" data-t="${t.from}" data-ref="${t.ref}" style="--c:var(--au-${t.author})"></span>`;
}

/** The arrow of a chip or of a tag: its source block and its chip's data-ref as written. */
export function targetAt<T extends Pick<TargetRef, "from" | "ref">>(targets: readonly T[], from: string | undefined, ref: string | undefined): T | undefined {
  return targets.find(t => t.from === from && t.ref === ref);
}
