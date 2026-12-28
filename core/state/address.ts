// The address of a block or of lines in it: one model, one grammar, one place that reads and writes it. Pure: no
// DOM, no git, no file. Every reader of an address (a block's refs, [[…]] marks in its text, old data-ref markup and
// <i class="bid"> chips, tour focus, arrange.near, the page's arrows and the Workspace's text links) goes through here.
//
// What the author can write today (docs/FORMAT.md, unchanged):
//   "C3"             the whole block            → { kind: "whole", block: "C3" }
//   "C3:10"          one line                   → { kind: "lines", block: "C3", a: 10, b: 10 }
//   "C3:10-12"       an inclusive range         → { kind: "lines", block: "C3", a: 10, b: 12 }
//   "ns/C3:10-12"    a block of another namespace (inside a project): block is the full gid "ns/C3"
// and in a tour also the prototype's tuple ["C3", 10, 12].
//
// A block of a side-aware kind (a future diff) has two numberings, so a line address there must say which side it
// means. SideLinesReference is that contract. It is internal: there is no written syntax for it yet, and nothing
// that reads a description or a page produces one.

/** A gid: "C3", or "ns/C3" for a block of another namespace. */
export type Gid = string;
export type Side = "base" | "head";

export interface WholeReference { kind: "whole"; block: Gid }
/** Lines of a code or text block: one numbering. 1 ≤ a ≤ b once validated against the block. */
export interface LinesReference { kind: "lines"; block: Gid; a: number; b: number }
/** Lines of one side of a side-aware block. Internal only (no syntax yet). */
export interface SideLinesReference { kind: "side-lines"; block: Gid; side: Side; a: number; b: number }

/** What the written syntax can say. */
export type BlockReference = WholeReference | LinesReference;
/** Every address the core knows, the internal side-aware one included. */
export type AnyReference = BlockReference | SideLinesReference;

/**
 * How a kind of block numbers its lines. none: no lines (explain, comment). lines: one numbering (code, text).
 * sides: base and head numberings, each line address names its side.
 */
export type LineModel = "none" | "lines" | "sides";

/** The addresses a block with that line model accepts: a line without a side cannot even be typed for "sides". */
export type ReferenceFor<M extends LineModel> =
  M extends "lines" ? WholeReference | LinesReference
  : M extends "sides" ? WholeReference | SideLinesReference
  : WholeReference;

// ---------- grammar ----------

/** Pieces of the grammar, for the few readers that must find addresses inside markup. */
export const NS_SRC = "[a-z][a-z0-9_-]*";
export const ID_SRC = "[A-Z]\\d+";
export const GID_SRC = `(?:${NS_SRC}\\/)?${ID_SRC}`;
/** A line suffix as written after the id: ":10" or ":10-12" (digits as written, leading zeros included). */
export const LINES_SRC = ":\\d+(?:-\\d+)?";

const REF_RE = new RegExp(`^(?:(${NS_SRC})\\/)?(${ID_SRC})(?::(\\d+)(?:-(\\d+))?)?$`);

/**
 * An address as written, before any check of its range: the old { block, ns?, a?, b? } shape that the build and
 * its callers have always used (a reversed range still reads; the caller reports it). Null when it is no address.
 * The text is trimmed first, as the description reader always did.
 */
export interface WrittenReference { block: Gid; ns?: string; a?: number; b?: number }

export function readReference(text: unknown): WrittenReference | null {
  const m = typeof text === "string" ? text.trim().match(REF_RE) : null;
  if (!m) return null;
  const r: WrittenReference = m[1] ? { block: `${m[1]}/${m[2]}`, ns: m[1] } : { block: m[2]! };
  if (m[3] === undefined) return r;
  const a = +m[3], b = m[4] === undefined ? a : +m[4];
  return { ...r, a, b };
}

/** Like readReference, but the text must be the address exactly, with nothing around it (markup attribute values). */
export function readExactReference(text: string): WrittenReference | null {
  return text === text.trim() ? readReference(text) : null;
}

export type ParseError = "syntax" | "reversed";
export type Parsed = { ok: true; ref: BlockReference } | { ok: false; error: ParseError };

/** A written address as the model: whole or lines, with a ≤ b. */
export function parseReference(text: unknown): Parsed {
  const w = readReference(text);
  if (!w) return { ok: false, error: "syntax" };
  return fromWritten(w);
}

/** The model of a written address (readReference's shape, or a tour tuple), with a ≤ b. */
export function fromWritten(w: WrittenReference): Parsed {
  if (w.a === undefined || w.b === undefined) return { ok: true, ref: { kind: "whole", block: w.block } };
  if (w.b < w.a) return { ok: false, error: "reversed" };
  return { ok: true, ref: { kind: "lines", block: w.block, a: w.a, b: w.b } };
}

/** The canonical text of an address: "C3", "C3:10", "C3:10-12", "ns/C3:…". Equal addresses have equal text. */
export function formatReference(ref: BlockReference): string {
  return ref.kind === "whole" ? ref.block : `${ref.block}:${ref.a === ref.b ? ref.a : `${ref.a}-${ref.b}`}`;
}

/** The canonical text of an address written in the old shape (a, b both or neither). */
export function formatWritten(w: { block: Gid; a?: number | undefined; b?: number | undefined }): string {
  return formatReference(w.a !== undefined && w.b !== undefined ? { kind: "lines", block: w.block, a: w.a, b: w.b } : { kind: "whole", block: w.block });
}

/** The namespace of a gid ("" for the project's own blocks), and its local id. */
export function splitGid(gid: Gid): { ns: string; id: string } {
  const cut = gid.indexOf("/");
  return cut < 0 ? { ns: "", id: gid } : { ns: gid.slice(0, cut), id: gid.slice(cut + 1) };
}

/** A local address of a namespace's review as the project sees it: "C1:8" in "money" → "money/C1:8". */
export function qualify(ref: BlockReference, ns: string): BlockReference {
  if (!ns || ref.block.includes("/")) return ref;
  return { ...ref, block: `${ns}/${ref.block}` };
}

// ---------- ranges ----------

/** A range in an edge id: always "a-b", one line as "13-13" (the format of linkId). */
export const rangeKey = (r: { a: number; b: number }): string => `${r.a}-${r.b}`;

/** A range as a reader sees it on a chip or an arrow end: "8" or "8–9". */
export const rangeLabel = (r: { a: number; b: number }): string => (r.a === r.b ? `${r.a}` : `${r.a}–${r.b}`);

// ---------- tour focus ----------

/** A focus entry as a description may write it: an address string, or the prototype's ["C3", 10, 12]. */
export function readFocus(entry: unknown): WrittenReference | null {
  if (!Array.isArray(entry)) return readReference(entry);
  const [block, a, b] = entry as unknown[];
  return entry.length === 3 && typeof block === "string" && Number.isInteger(a) && Number.isInteger(b)
    ? { block, a: a as number, b: b as number }
    : null;
}

/** A focus entry as the page data carries it: a gid for a whole block, [gid, a, b] for lines. */
export type FocusEntry = string | [string, number, number];

export function toFocusEntry(ref: Pick<WrittenReference, "block" | "a" | "b">): FocusEntry {
  return ref.a === undefined || ref.b === undefined ? ref.block : [ref.block, ref.a, ref.b];
}

/** The page data's focus entry back as an address (the data is already checked; nothing is parsed). */
export function fromFocusEntry(entry: FocusEntry): BlockReference {
  return typeof entry === "string" ? { kind: "whole", block: entry } : { kind: "lines", block: entry[0], a: entry[1], b: entry[2] };
}

// ---------- marks inside a body ----------

/** [[C3:10-12|text]], [[C3]] and [[see:C3]], as written in an explanation or a comment (HTML or Markdown). */
const INLINE_MARK_SRC = "\\[\\[(see:)?([^\\]|]+?)(?:\\|([^\\]]*))?\\]\\]";
const MARKUP_REF_SRC = 'data-ref="([^"]*)"';
const BID_SRC = 'class="bid">([^<]*)<';

/**
 * One mark found in a body, in the order of the text. inline: [[…]] (label: the text after "|", undefined when
 * none). see: [[see:…]]. markup: data-ref="…" written as page markup. bid: <i class="bid">…</i>. text: what names
 * the target, as written (not trimmed).
 */
export interface Mark { at: number; form: "inline" | "see" | "markup" | "bid"; text: string; label?: string }

export function scanMarks(body: string): Mark[] {
  const out: Mark[] = [];
  for (const m of body.matchAll(new RegExp(INLINE_MARK_SRC, "g"))) {
    out.push({ at: m.index!, form: m[1] ? "see" : "inline", text: m[2]!, ...(m[3] !== undefined ? { label: m[3] } : {}) });
  }
  for (const m of body.matchAll(new RegExp(MARKUP_REF_SRC, "g"))) out.push({ at: m.index!, form: "markup", text: m[1]! });
  for (const m of body.matchAll(new RegExp(BID_SRC, "g"))) out.push({ at: m.index!, form: "bid", text: m[1]! });
  return out.sort((x, y) => x.at - y.at);
}

/** Replace every [[…]] mark of a body: see is true for [[see:…]], label is the text after "|" (undefined: none). */
export function replaceInlineMarks(body: string, f: (text: string, see: boolean, label: string | undefined) => string): string {
  return body.replace(new RegExp(INLINE_MARK_SRC, "g"), (_m, see: string | undefined, text: string, label: string | undefined) => f(text, Boolean(see), label));
}

/** The values of data-ref="…" attributes of a page body, in order, as written (the anchors arrows start from). */
export function markupRefs(html: string): { at: number; text: string }[] {
  return Array.from(html.matchAll(new RegExp(MARKUP_REF_SRC, "g")), m => ({ at: m.index!, text: m[1]! }));
}

/**
 * The page markup of a namespace's review as the project shows it: local data-ref values and bid chips get the
 * namespace, and so does the label of a ref chip ("C1 · 8" → "money/C1 · 8"). Addresses already namespaced, and
 * values that are not exactly a local address, stay as they are.
 */
export function qualifyMarkup(html: string, ns: string): string {
  if (!ns || !html) return html;
  return html
    .replace(new RegExp(`(<span class="ref" data-ref=")(${ID_SRC})((?:${LINES_SRC})?)(">)(${ID_SRC})(?=[ <])`, "g"), (_m, a: string, id: string, r: string, b: string, label: string) => `${a}${ns}/${id}${r}${b}${ns}/${label}`)
    .replace(new RegExp(`data-ref="(${ID_SRC})((?:${LINES_SRC})?)"`, "g"), (_m, id: string, r: string) => `data-ref="${ns}/${id}${r}"`)
    .replace(new RegExp(`class="bid">(${ID_SRC})<`, "g"), (_m, id: string) => `class="bid">${ns}/${id}<`);
}

// ---------- an address against the block it names ----------

/**
 * Why an address does not fit the block it names, or null when it fits. no-lines: lines of a block without lines.
 * needs-side: a line of a side-aware block without its side. unexpected-side: a side on a block with one numbering.
 */
export type FitError = "no-lines" | "needs-side" | "unexpected-side";

export function checkFor(ref: AnyReference, model: LineModel): FitError | null {
  if (ref.kind === "whole") return null;
  if (model === "none") return "no-lines";
  if (ref.kind === "lines") return model === "sides" ? "needs-side" : null;
  return model === "sides" ? null : "unexpected-side";
}

/** Narrow an address to the ones a line model accepts (the type-level form of checkFor). */
export function fitFor<M extends LineModel>(ref: AnyReference, model: M): ReferenceFor<M> | null {
  return checkFor(ref, model) === null ? (ref as ReferenceFor<M>) : null;
}

/**
 * The key of one visible row target: a block, a side (null for one numbering) and a line. The future index
 * (gid, side, n) → row of a side-aware block is keyed by this; a context row of a diff has two keys.
 */
export function lineKey(block: Gid, side: Side | null, n: number): string {
  return `${block}\u0000${side ?? ""}\u0000${n}`;
}
