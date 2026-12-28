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
// A Diff block (canvas-review/1.1) has two numberings, base and head, so a line address there names its side:
//   "D1:base:121", "D1:head:120-122"   → { kind: "side-lines", block: "D1", side: "base", a: 121, b: 121 }
// "D1:121" names no side and is refused for a Diff block (checkFor: needs-side); "C1:base:3" is refused for a block
// with one numbering (unexpected-side). The letter of the id does not decide the kind.
// ---------- grammar ----------
/** Pieces of the grammar, for the few readers that must find addresses inside markup. */
export const NS_SRC = "[a-z][a-z0-9_-]*";
export const ID_SRC = "[A-Z]\\d+";
export const GID_SRC = `(?:${NS_SRC}\\/)?${ID_SRC}`;
/** A line suffix as written after the id: ":10", ":10-12", ":base:10", ":head:10-12" (digits as written). */
export const LINES_SRC = ":(?:(?:base|head):)?\\d+(?:-\\d+)?";
const REF_RE = new RegExp(`^(?:(${NS_SRC})\\/)?(${ID_SRC})(?::(?:(base|head):)?(\\d+)(?:-(\\d+))?)?$`);
export function readReference(text) {
    const m = typeof text === "string" ? text.trim().match(REF_RE) : null;
    if (!m)
        return null;
    const r = m[1] ? { block: `${m[1]}/${m[2]}`, ns: m[1] } : { block: m[2] };
    if (m[4] === undefined)
        return r;
    const a = +m[4], b = m[5] === undefined ? a : +m[5];
    return m[3] ? { ...r, side: m[3], a, b } : { ...r, a, b };
}
/** Like readReference, but the text must be the address exactly, with nothing around it (markup attribute values). */
export function readExactReference(text) {
    return text === text.trim() ? readReference(text) : null;
}
/** A written address as the model: whole, lines or side-lines, with a ≤ b. */
export function parseReference(text) {
    const w = readReference(text);
    if (!w)
        return { ok: false, error: "syntax" };
    return fromWritten(w);
}
/** The model of a written address (readReference's shape, or a tour tuple), with a ≤ b. */
export function fromWritten(w) {
    if (w.a === undefined || w.b === undefined)
        return { ok: true, ref: { kind: "whole", block: w.block } };
    if (w.b < w.a)
        return { ok: false, error: "reversed" };
    if (w.side)
        return { ok: true, ref: { kind: "side-lines", block: w.block, side: w.side, a: w.a, b: w.b } };
    return { ok: true, ref: { kind: "lines", block: w.block, a: w.a, b: w.b } };
}
/** The canonical text of an address: "C3", "C3:10", "C3:10-12", "D1:base:121", "ns/C3:…". Equal addresses, equal text. */
export function formatReference(ref) {
    if (ref.kind === "whole")
        return ref.block;
    const range = ref.a === ref.b ? `${ref.a}` : `${ref.a}-${ref.b}`;
    return ref.kind === "side-lines" ? `${ref.block}:${ref.side}:${range}` : `${ref.block}:${range}`;
}
/** The canonical text of an address written in the old shape (a, b both or neither; side when it has one). */
export function formatWritten(w) {
    return formatReference(asReference(w));
}
/** The model of an address in the old shape, whatever its range order (the checks that report order come first). */
export function asReference(w) {
    if (w.a === undefined || w.b === undefined)
        return { kind: "whole", block: w.block };
    return w.side ? { kind: "side-lines", block: w.block, side: w.side, a: w.a, b: w.b } : { kind: "lines", block: w.block, a: w.a, b: w.b };
}
/** The namespace of a gid ("" for the project's own blocks), and its local id. */
export function splitGid(gid) {
    const cut = gid.indexOf("/");
    return cut < 0 ? { ns: "", id: gid } : { ns: gid.slice(0, cut), id: gid.slice(cut + 1) };
}
/** A local address of a namespace's review as the project sees it: "C1:8" in "money" → "money/C1:8". */
export function qualify(ref, ns) {
    if (!ns || ref.block.includes("/"))
        return ref;
    return { ...ref, block: `${ns}/${ref.block}` };
}
// ---------- ranges ----------
/** A range in an edge id: always "a-b", one line as "13-13"; a Diff side before it, "base:121-121" (linkId). */
export const rangeKey = (r) => `${r.side ? `${r.side}:` : ""}${r.a}-${r.b}`;
/** A range as a reader sees it on a chip or an arrow end: "8" or "8–9". */
export const rangeLabel = (r) => (r.a === r.b ? `${r.a}` : `${r.a}–${r.b}`);
// ---------- tour focus ----------
/** A focus entry as a description may write it: an address string, or the prototype's ["C3", 10, 12]. */
export function readFocus(entry) {
    if (!Array.isArray(entry))
        return readReference(entry);
    const [block, a, b] = entry;
    return entry.length === 3 && typeof block === "string" && Number.isInteger(a) && Number.isInteger(b)
        ? { block, a: a, b: b }
        : null;
}
export function toFocusEntry(ref) {
    if (ref.a === undefined || ref.b === undefined)
        return ref.block;
    return ref.side ? [ref.block, ref.side, ref.a, ref.b] : [ref.block, ref.a, ref.b];
}
/** The page data's focus entry back as an address (the data is already checked; nothing is parsed). */
export function fromFocusEntry(entry) {
    if (typeof entry === "string")
        return { kind: "whole", block: entry };
    if (entry.length === 4)
        return { kind: "side-lines", block: entry[0], side: entry[1], a: entry[2], b: entry[3] };
    return { kind: "lines", block: entry[0], a: entry[1], b: entry[2] };
}
// ---------- marks inside a body ----------
/** [[C3:10-12|text]], [[C3]] and [[see:C3]], as written in an explanation or a comment (HTML or Markdown). */
const INLINE_MARK_SRC = "\\[\\[(see:)?([^\\]|]+?)(?:\\|([^\\]]*))?\\]\\]";
const MARKUP_REF_SRC = 'data-ref="([^"]*)"';
const BID_SRC = 'class="bid">([^<]*)<';
export function scanMarks(body) {
    const out = [];
    for (const m of body.matchAll(new RegExp(INLINE_MARK_SRC, "g"))) {
        out.push({ at: m.index, form: m[1] ? "see" : "inline", text: m[2], ...(m[3] !== undefined ? { label: m[3] } : {}) });
    }
    for (const m of body.matchAll(new RegExp(MARKUP_REF_SRC, "g")))
        out.push({ at: m.index, form: "markup", text: m[1] });
    for (const m of body.matchAll(new RegExp(BID_SRC, "g")))
        out.push({ at: m.index, form: "bid", text: m[1] });
    return out.sort((x, y) => x.at - y.at);
}
/** Replace every [[…]] mark of a body: see is true for [[see:…]], label is the text after "|" (undefined: none). */
export function replaceInlineMarks(body, f) {
    return body.replace(new RegExp(INLINE_MARK_SRC, "g"), (_m, see, text, label) => f(text, Boolean(see), label));
}
/** The values of data-ref="…" attributes of a page body, in order, as written (the anchors arrows start from). */
export function markupRefs(html) {
    return Array.from(html.matchAll(new RegExp(MARKUP_REF_SRC, "g")), m => ({ at: m.index, text: m[1] }));
}
/**
 * The page markup of a namespace's review as the project shows it: local data-ref values and bid chips get the
 * namespace, and so does the label of a ref chip ("C1 · 8" → "money/C1 · 8"). Addresses already namespaced, and
 * values that are not exactly a local address, stay as they are.
 */
export function qualifyMarkup(html, ns) {
    if (!ns || !html)
        return html;
    return html
        .replace(new RegExp(`(<span class="ref" data-ref=")(${ID_SRC})((?:${LINES_SRC})?)(">)(${ID_SRC})(?=[ <])`, "g"), (_m, a, id, r, b, label) => `${a}${ns}/${id}${r}${b}${ns}/${label}`)
        .replace(new RegExp(`data-ref="(${ID_SRC})((?:${LINES_SRC})?)"`, "g"), (_m, id, r) => `data-ref="${ns}/${id}${r}"`)
        .replace(new RegExp(`class="bid">(${ID_SRC})<`, "g"), (_m, id) => `class="bid">${ns}/${id}<`);
}
export function checkFor(ref, model) {
    if (ref.kind === "whole")
        return null;
    if (model === "none")
        return "no-lines";
    if (ref.kind === "lines")
        return model === "sides" ? "needs-side" : null;
    return model === "sides" ? null : "unexpected-side";
}
/** Narrow an address to the ones a line model accepts (the type-level form of checkFor). */
export function fitFor(ref, model) {
    return checkFor(ref, model) === null ? ref : null;
}
/**
 * The key of one visible row target: a block, a side (null for one numbering) and a line. The future index
 * (gid, side, n) → row of a side-aware block is keyed by this; a context row of a diff has two keys.
 */
export function lineKey(block, side, n) {
    return `${block}\u0000${side ?? ""}\u0000${n}`;
}
