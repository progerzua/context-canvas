import { checkFor, lineKey } from "./address.js";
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
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nat = (v) => Number.isInteger(v) && v >= 0;
const SHA_RE = /^[0-9a-f]{40}$/;
const MODE_RE = /^[0-7]{6}$/;
function sideOf(v, name, problems) {
    if (v === null)
        return null;
    if (!isObj(v)) {
        problems.push({ where: name, message: `must be { "path": … } or null (a missing ${name} side)` });
        return null;
    }
    for (const k of Object.keys(v))
        if (!["path", "sha", "mode", "noNewlineAtEnd"].includes(k))
            problems.push({ where: name, message: `unknown field "${k}"` });
    if (typeof v.path !== "string" || !v.path)
        problems.push({ where: `${name}.path`, message: "must be a non-empty path" });
    if (v.sha !== undefined && (typeof v.sha !== "string" || !SHA_RE.test(v.sha)))
        problems.push({ where: `${name}.sha`, message: "must be a full commit SHA (40 hex digits)" });
    if (v.mode !== undefined && (typeof v.mode !== "string" || !MODE_RE.test(v.mode)))
        problems.push({ where: `${name}.mode`, message: `must be a file mode such as "100644"` });
    if (v.noNewlineAtEnd !== undefined && typeof v.noNewlineAtEnd !== "boolean")
        problems.push({ where: `${name}.noNewlineAtEnd`, message: "must be true or false" });
    return {
        path: typeof v.path === "string" ? v.path : "",
        sha: typeof v.sha === "string" ? v.sha : null,
        mode: typeof v.mode === "string" ? v.mode : null,
        noNewlineAtEnd: v.noNewlineAtEnd === true,
    };
}
/** The lines of a side a hunk shows, [first, last], or null when it shows none of that side. */
const spanOf = (h, side) => {
    const start = side === "base" ? h.baseStart : h.headStart, lines = side === "base" ? h.baseLines : h.headLines;
    return lines > 0 ? [start, start + lines - 1] : null;
};
const spanText = (s) => (s[0] === s[1] ? `${s[0]}` : `${s[0]}–${s[1]}`);
/**
 * Check a pair and give its normalized model, or every problem found. Rules (both inputs): each hunk's counts match
 * its rows; each side's numbers run on from its start without a gap; hunks are in order and do not overlap; numbers
 * are ≥ 1 and every row has at least one; no (side, number) twice; a missing side has no numbers. select keeps the
 * whole hunks that meet the given lines of a side, each once, in order; a selection that meets no hunk is a problem
 * (no neighbour stands in). Statuses: add, delete, rename (other path), mode (only the mode changed), modify.
 * A pair with no hunks and no change of path or mode is a problem: there is nothing to show.
 */
export function normalizeDiff(pair, select) {
    const problems = [];
    const p = (where, message) => { problems.push({ where, message }); };
    const base = sideOf(pair.base, "base", problems), head = sideOf(pair.head, "head", problems);
    if (pair.base === null && pair.head === null)
        p("", "a diff needs a base side, a head side or both (a new file has base null, a deleted one head null)");
    const hunks = [];
    if (!Array.isArray(pair.hunks))
        p("hunks", "must be a list of hunks");
    const seen = new Set();
    let last = null;
    (Array.isArray(pair.hunks) ? pair.hunks : []).forEach((h, i) => {
        const at = `hunks[${i}]`;
        if (!isObj(h))
            return p(at, "must be an object");
        for (const k of Object.keys(h))
            if (!["baseStart", "baseLines", "headStart", "headLines", "rows"].includes(k))
                p(at, `unknown field "${k}"`);
        const { baseStart, baseLines, headStart, headLines, rows } = h;
        if (!nat(baseStart) || !nat(baseLines) || !nat(headStart) || !nat(headLines))
            return p(at, `"baseStart", "baseLines", "headStart" and "headLines" must be whole numbers ≥ 0`);
        if (!Array.isArray(rows) || !rows.length)
            return p(`${at}.rows`, "must be a non-empty list of rows");
        if (baseLines > 0 && baseStart < 1)
            return p(at, `"baseStart" must be ≥ 1 when "baseLines" is ${baseLines}`);
        if (headLines > 0 && headStart < 1)
            return p(at, `"headStart" must be ≥ 1 when "headLines" is ${headLines}`);
        if (pair.base === null && (baseLines !== 0 || baseStart !== 0))
            return p(at, `base is null (a new file), so "baseStart" and "baseLines" must be 0`);
        if (pair.head === null && (headLines !== 0 || headStart !== 0))
            return p(at, `head is null (a deleted file), so "headStart" and "headLines" must be 0`);
        // Order: a hunk starts after the previous one ends, on each side (a side with no lines gives the line it follows).
        const prev = last;
        if (prev && ((baseLines ? baseStart <= prev.base : baseStart < prev.base) || (headLines ? headStart <= prev.head : headStart < prev.head))) {
            return p(at, `starts before the previous hunk ends (hunks are in order and do not overlap)`);
        }
        last = { base: baseLines ? baseStart + baseLines - 1 : baseStart, head: headLines ? headStart + headLines - 1 : headStart };
        const out = [];
        let nb = baseStart, nh = headStart, ok = true;
        rows.forEach((r, k) => {
            const w = `${at}.rows[${k}]`;
            if (!ok)
                return;
            if (!isObj(r)) {
                ok = false;
                return p(w, "must be an object");
            }
            for (const f of Object.keys(r))
                if (!["base", "head", "text"].includes(f))
                    p(w, `unknown field "${f}"`);
            const b = r.base, hd = r.head;
            if (typeof r.text !== "string") {
                ok = false;
                return p(`${w}.text`, "must be a string");
            }
            if (r.text.includes("\n")) {
                ok = false;
                return p(`${w}.text`, "is one line: it cannot contain a newline");
            }
            if (b !== null && (!Number.isInteger(b) || b < 1)) {
                ok = false;
                return p(`${w}.base`, "must be a line number ≥ 1 or null");
            }
            if (hd !== null && (!Number.isInteger(hd) || hd < 1)) {
                ok = false;
                return p(`${w}.head`, "must be a line number ≥ 1 or null");
            }
            if (b === null && hd === null) {
                ok = false;
                return p(w, "needs a base number, a head number or both");
            }
            if (b !== null) {
                const want = baseLines === 0 ? null : nb;
                if (want === null || b !== want || nb > baseStart + baseLines - 1) {
                    ok = false;
                    return p(`${w}.base`, `is ${b}, but base runs on ${baseLines ? `from ${baseStart} to ${baseStart + baseLines - 1}` : "nowhere in this hunk (baseLines 0)"}${want !== null && b !== want ? `: expected ${want} here` : ""}`);
                }
                nb++;
            }
            if (hd !== null) {
                const want = headLines === 0 ? null : nh;
                if (want === null || hd !== want || nh > headStart + headLines - 1) {
                    ok = false;
                    return p(`${w}.head`, `is ${hd}, but head runs on ${headLines ? `from ${headStart} to ${headStart + headLines - 1}` : "nowhere in this hunk (headLines 0)"}${want !== null && hd !== want ? `: expected ${want} here` : ""}`);
                }
                nh++;
            }
            for (const key of [b !== null ? `base ${b}` : null, hd !== null ? `head ${hd}` : null]) {
                if (!key)
                    continue;
                if (seen.has(key)) {
                    ok = false;
                    return p(w, `${key} is already a row of this diff`);
                }
                seen.add(key);
            }
            out.push({ rowId: rowIdOf(b, hd), base: b, head: hd, text: r.text, change: changeOf(b, hd) });
        });
        if (!ok)
            return;
        if (nb !== baseStart + baseLines)
            return p(at, `"baseLines" is ${baseLines}, but the rows have ${nb - baseStart} base lines`);
        if (nh !== headStart + headLines)
            return p(at, `"headLines" is ${headLines}, but the rows have ${nh - headStart} head lines`);
        hunks.push({ baseStart, baseLines, headStart, headLines, rows: out });
    });
    if (problems.length)
        return { model: null, problems };
    const status = !base ? "add" : !head ? "delete" : base.path !== head.path ? "rename"
        : base.mode !== null && head.mode !== null && base.mode !== head.mode && !hunks.length ? "mode" : "modify";
    if (status === "modify" && !hunks.length) {
        return { model: null, problems: [{ where: "hunks", message: "the pair has no change to show: no hunks, the same path and the same mode" }] };
    }
    let shown = hunks;
    if (select !== undefined) {
        if (!Array.isArray(select) || !select.length)
            return { model: null, problems: [{ where: "select", message: `must be a non-empty list of { "side": "base" | "head", "from": n, "to": n }` }] };
        if (!hunks.length)
            return { model: null, problems: [{ where: "select", message: `the pair has no lines to select (${status === "mode" ? "only its mode changed" : "a rename without changes"})` }] };
        const keep = new Set();
        select.forEach((s, i) => {
            const w = `select[${i}]`;
            if (!isObj(s) || (s.side !== "base" && s.side !== "head") || !Number.isInteger(s.from) || !Number.isInteger(s.to) || s.from < 1 || s.to < s.from) {
                return p(w, `must be { "side": "base" | "head", "from": n, "to": n } with 1 ≤ from ≤ to`);
            }
            for (const k of Object.keys(s))
                if (!["side", "from", "to"].includes(k))
                    p(w, `unknown field "${k}"`);
            const side = s.side, from = s.from, to = s.to;
            if ((side === "base" ? base : head) === null)
                return p(w, `there is no ${side} side (${side === "base" ? "a new file" : "a deleted file"})`);
            const met = hunks.map((h, k) => [k, spanOf(h, side)]).filter(([, sp]) => sp && sp[0] <= to && sp[1] >= from).map(([k]) => k);
            if (!met.length) {
                const have = hunks.map(h => spanOf(h, side)).filter((x) => x !== null).map(spanText).join(", ") || "none";
                return p(w, `${side} ${spanText([from, to])} is in no hunk (the hunks show ${side} ${have})`);
            }
            for (const k of met)
                keep.add(k);
        });
        if (problems.length)
            return { model: null, problems };
        shown = hunks.filter((_, k) => keep.has(k));
    }
    return { model: { status, origin: pair.origin, base, head, hunks: shown }, problems: [] };
}
// ---------- visible rows, their index and the one range resolver (Code, Text and Diff) ----------
/** The rows of a Code or Text block: one per shown line, rowId "n<line>", address (null, line). */
export function rowsOfLines(segments) {
    return segments.flatMap(s => s.lines.map(l => ({ rowId: `n${l.n}`, addresses: [{ side: null, n: l.n }], text: l.text, change: l.added ? "added" : "plain" })));
}
/** The rows of a Diff block, hunk after hunk: a context row has two addresses, base and head. */
export function rowsOfDiff(model) {
    return model.hunks.flatMap(h => h.rows.map(r => ({
        rowId: r.rowId,
        addresses: [...(r.base !== null ? [{ side: "base", n: r.base }] : []), ...(r.head !== null ? [{ side: "head", n: r.head }] : [])],
        text: r.text,
        change: r.change,
    })));
}
export function indexRows(block, model, rows) {
    const byKey = new Map(), order = new Map();
    rows.forEach((r, i) => {
        order.set(r.rowId, i);
        for (const a of r.addresses)
            byKey.set(lineKey(block, a.side, a.n), r.rowId);
    });
    return { block, model, rows: byKey, order };
}
export function resolveRange(ref, index) {
    const fit = checkFor(ref, index.model);
    if (fit)
        return { ok: false, reason: fit };
    if (ref.kind === "whole")
        return { ok: true, rows: [] };
    const side = ref.kind === "side-lines" ? ref.side : null;
    const rows = new Set(), missing = [];
    for (let n = ref.a; n <= ref.b; n++) {
        const id = index.rows.get(lineKey(index.block, side, n));
        if (id === undefined)
            missing.push(n);
        else
            rows.add(id);
    }
    if (missing.length)
        return { ok: false, reason: "missing", missing };
    return { ok: true, rows: [...rows].sort((x, y) => index.order.get(x) - index.order.get(y)) };
}
/**
 * How many lines of each side lie between two shown hunks, for the label of the gap. Git numbers a side with no lines
 * in a hunk by the line it comes after, so a side's last shown line is start + lines - 1, or start when it has none;
 * and the next hunk begins after line start - 1, or after start when it has none on that side.
 */
export function skippedBetween(prev, next) {
    const last = (start, lines) => (lines > 0 ? start + lines - 1 : start);
    const before = (start, lines) => (lines > 0 ? start - 1 : start);
    return {
        base: Math.max(0, before(next.baseStart, next.baseLines) - last(prev.baseStart, prev.baseLines)),
        head: Math.max(0, before(next.headStart, next.headLines) - last(prev.headStart, prev.headLines)),
    };
}
/** The numbers a block shows on a side (null: one numbering), as runs "118–124, 130": for messages. */
export function shownRuns(rows, side) {
    const ns = rows.flatMap(r => r.addresses.filter(a => a.side === side).map(a => a.n)).sort((a, b) => a - b);
    const out = [];
    for (const n of ns) {
        const r = out.at(-1);
        if (r && n === r[1] + 1)
            r[1] = n;
        else
            out.push([n, n]);
    }
    return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ");
}
