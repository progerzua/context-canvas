/** The rowId of a row from its numbers (the one place that writes it). */
export function rowIdOf(base, head) {
    if (base !== null && head !== null)
        return `b${base}.h${head}`;
    if (base !== null)
        return `b${base}`;
    if (head !== null)
        return `h${head}`;
    throw new RangeError("a diff row needs a base or a head number");
}
/** The change of a row from its numbers. */
export function changeOf(base, head) {
    return base !== null && head !== null ? "context" : base !== null ? "del" : "add";
}
// ---------- tokens: what the highlighter gives the page ----------
/**
 * The classes a token may carry. Anything else is drawn as plain text. "" is plain text (no span). The page writes
 * <span class="t-<cls>"> around the escaped text of a token; never markup from the highlighter.
 */
export const TOKEN_CLASSES = ["", "kw", "str", "com", "num", "fn", "cls", "bi", "self", "dec", "h", "tick", "tag", "attr", "var"];
/** Whether tokens are a faithful split of a text into allowed classes (what the page may trust). */
export function tokensFit(tokens, text) {
    let joined = "";
    for (const t of tokens) {
        if (!Array.isArray(t) || t.length !== 2 || typeof t[1] !== "string" || !TOKEN_CLASSES.includes(t[0]))
            return false;
        joined += t[1];
    }
    return joined === text;
}
