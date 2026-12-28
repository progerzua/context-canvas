// Links and backlinks of a Project, and the temporary looks a reader takes along them. Pure: no DOM, no git.
//
// The only source of edges is what an author wrote as a link (a block's refs, a [[…]] in its text, an old
// data-ref markup). A [[see:…]] chip navigates but is no edge. Being next to each other in a Tour or on a canvas
// makes no edge.
// Following a link changes nothing that is kept: not the Tour, its order, the Collection, pins or the Project.
// A look lives in the pane's state only (PeekState), per reading source and occurrence.
//
// This file holds the shared types (wave 4 contract). The functions come in later commits:
//   buildLinkIndex(project, links, blocks) → LinkIndex
//   linksOf(index, gid, context) → LinkLists
//   resolveLink(index, linkId, dir, context) → Resolution
//   reducePeek(state, action, context) → PeekState;  parsePeekState(unknown) → PeekState | null
import { rangeKey } from "./address.js";
// ---------- the index ----------
const rangeOf = (l) => (l.a !== undefined && l.b !== undefined ? { a: l.a, b: l.b } : null);
/** The id of an edge: "<from>→<to>", "<from>→<to>:<a>-<b>", or for a Diff side "<from>→<to>:<side>:<a>-<b>". */
export const linkId = (from, to, range, side) => `${from}→${to}${range ? `:${rangeKey({ ...range, side: side ?? null })}` : ""}`;
/**
 * The links of a Project from what its authors wrote (PageData.links), once per catalog. blocks: every gid of
 * the Project, in its order (the order of backlinks, and how a missing end is told). The input is not changed.
 */
export function buildLinkIndex(project, inputs, blocks) {
    const links = {};
    const outgoing = {};
    const order = [];
    for (const l of inputs) {
        const range = rangeOf(l);
        const id = linkId(l.from, l.to, range, l.side);
        let e = links[id];
        if (!e) {
            e = { id, from: l.from, to: l.to, range, ...(range && l.side ? { side: l.side } : {}), labels: [], origins: [], navOnly: true };
            links[id] = e;
            order.push(id);
            (outgoing[l.from] ??= []).push(id);
        }
        const label = l.label.trim();
        if (label && !e.labels.includes(label))
            e.labels.push(label);
        if (!e.origins.includes(l.origin))
            e.origins.push(l.origin);
        if (l.origin !== "see")
            e.navOnly = false;
    }
    // Backlinks in the order of their source blocks in the Project, then the order they were written.
    const at = new Map(blocks.map((g, i) => [g, i]));
    const rank = (id) => at.get(links[id].from) ?? Number.MAX_SAFE_INTEGER;
    const incoming = {};
    for (const id of order.map((id, i) => [id, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(x => x[0])) {
        const e = links[id];
        if (!e.navOnly)
            (incoming[e.to] ??= []).push(id);
    }
    return { project, links, outgoing, incoming, blocks: [...blocks] };
}
const sets = new WeakMap();
const setOf = (list) => {
    let s = sets.get(list);
    if (!s) {
        s = new Set(list);
        sets.set(list, s);
    }
    return s;
};
/**
 * The two lists of one block: its outgoing links and its backlinks, see chips (navOnly) left out of both. Reads
 * only this block's entries of the index (and the sets of the context, built once per list given).
 */
export function linksOf(index, gid, context) {
    const blocks = setOf(index.blocks), members = setOf(context.members);
    const article = context.articleBlocks ? setOf(context.articleBlocks) : null;
    const status = (g) => !blocks.has(g) ? "missing" : article?.has(g) ? "in-article" : members.has(g) ? "in-collection" : "off-collection";
    const item = (id, dir) => {
        const link = index.links[id];
        if (!link || link.navOnly)
            return null;
        const other = dir === "out" ? link.to : link.from;
        return { link, dir, other, lines: link.range ? { ...link.range } : null, status: status(other) };
    };
    const list = (ids, dir) => (ids ?? []).map(id => item(id, dir)).filter((x) => x !== null);
    return { outgoing: list(index.outgoing[gid], "out"), incoming: list(index.incoming[gid], "in") };
}
const covers = (shown, wanted) => shown === null || (shown.a <= wanted.a && shown.b >= wanted.b);
/**
 * Follow one link (dir "out": to its target; dir "in": back to its author). The address's expected origin is
 * fixed here, from the provenance given now. A missing block or an origin that did not resolve is refused with
 * why; nothing similar is offered. "To the step": the article's places that show the target: the same lines
 * first, then those that cover them (a whole-block member covers any lines); for an incoming link, places
 * showing the author's block whole. go: the one place to go to without asking, else null.
 */
export function resolveLink(index, id, dir, context) {
    const link = index.links[id];
    if (!link)
        return { ok: false, target: "", reason: "missing-block", message: `посилання ${id} немає в Project ${index.project}` };
    const target = dir === "out" ? link.to : link.from;
    if (!index.blocks.includes(target)) {
        return { ok: false, target, reason: "missing-block", message: `блока ${target} немає в Project ${index.project}` };
    }
    const prov = context.provenance.get(target);
    if (!prov || !prov.ok) {
        return { ok: false, target, reason: "provenance-unresolved", message: `походження ${target} не визначено${prov && !prov.ok ? `: ${prov.errors.join("; ")}` : ""}` };
    }
    const range = dir === "out" && link.range ? { ...link.range } : null;
    const about = dir === "in" && link.range ? { ...link.range } : null;
    const address = {
        project: context.ref.project, collection: context.ref.collection, block: target, range, expected: { ...prov.value },
    };
    const view = context.view && context.view.state === "ready" ? context.view : null;
    const steps = [];
    let shown = false;
    if (view) {
        for (const item of view.items) {
            for (const t of item.targets) {
                if (t.block !== target || t.status !== "on")
                    continue;
                shown = true;
                const match = range === null
                    ? (t.range === null ? "exact" : null)
                    : (t.range && t.range.a === range.a && t.range.b === range.b ? "exact" : covers(t.range, range) ? "covers" : null);
                if (!match)
                    continue;
                steps.push({
                    key: item.key, n: item.n, title: item.title || item.key, match,
                    step: item.step ? { ...item.step } : null, position: item.kind === "group" ? t.position : null,
                });
            }
        }
    }
    steps.sort((x, y) => (x.match === y.match ? 0 : x.match === "exact" ? -1 : 1) || x.n - y.n);
    const exact = steps.filter(s => s.match === "exact");
    const go = exact.length === 1 ? exact[0] : exact.length === 0 && steps.length === 1 ? steps[0] : null;
    const member = context.members.includes(target);
    const status = shown ? "in-article" : member ? "in-collection" : "off-collection";
    const note = status === "off-collection"
        ? `${target} не входить у Collection ${context.ref.collection}: показано без додавання до неї`
        : null;
    return { ok: true, target, address, about, status, note, steps, go };
}
/** No looks yet. The first mode is "append", as in the agreed dark mock-up. */
export function emptyPeek(ref, source, mode = "append") {
    return { v: 1, ref: { ...ref }, source: { ...source }, mode, slots: {}, roots: {}, next: 1 };
}
export const peekRootKey = (root) => root.position === null ? root.key : `${root.key}#${root.position}`;
const copyState = (s) => ({
    ...s, ref: { ...s.ref }, source: { ...s.source }, roots: { ...s.roots },
    slots: Object.fromEntries(Object.entries(s.slots).map(([k, v]) => [k, { ...v, root: { ...v.root }, path: [...v.path] }])),
});
/** Remove a card and every card below it (in place, on a copy). */
function discard(s, id) {
    while (id !== null) {
        const slot = s.slots[id];
        if (!slot)
            return;
        delete s.slots[id];
        if (slot.parent !== null) {
            const p = s.slots[slot.parent];
            if (p && p.child === id)
                p.child = null;
        }
        else {
            const rk = peekRootKey(slot.root);
            if (s.roots[rk] === id)
                delete s.roots[rk];
        }
        id = slot.child;
    }
}
const shownOf = (slot) => slot.path[slot.path.length - 1];
const targetOf = (e) => (e && e.resolution.target ? e.resolution.target : null);
/** The blocks of the article item a chain hangs under (one target for a group's position). */
function rootBlocks(context, root) {
    const view = context.view;
    if (!view || view.state !== "ready")
        return null;
    const item = view.items.find(i => i.key === root.key);
    if (!item)
        return null;
    if (root.position !== null) {
        if (item.kind !== "group")
            return null;
        const t = item.targets[root.position];
        return t ? [t.block] : null;
    }
    return item.targets.map(t => t.block);
}
/**
 * Where target is already shown above this place: a card of the chain (its shown look), or the article item
 * itself (slot "", index -1). Only what is shown counts, not a card's Back history.
 */
function cycleOf(s, context, root, from, target) {
    for (let id = from; id !== null; id = s.slots[id]?.parent ?? null) {
        const slot = s.slots[id];
        if (!slot)
            break;
        if (targetOf(shownOf(slot)) === target)
            return { slot: id, index: slot.path.length - 1 };
    }
    return rootBlocks(context, root)?.includes(target) ? { slot: "", index: -1 } : null;
}
const sameTrigger = (e, link, dir) => !!e && e.link === link && e.dir === dir;
/**
 * The next state of a pane's looks. Pure: the state given is not changed.
 * open under an article item (from null): the same active link closes its card; another link replaces it.
 * open inside a card: replace mode pushes onto that card (its tail below goes); append mode opens the card
 * below, the same active link there closes it, another link replaces it and its tail.
 * close: the card and all below. back: the card's previous look (its tail below goes).
 * mode: from the next link. reconcile: see PeekAction.
 */
export function reducePeek(state, action, context) {
    const s = copyState(state);
    switch (action.kind) {
        case "mode":
            s.mode = action.mode;
            return s;
        case "close":
            discard(s, s.slots[action.slot] ? action.slot : null);
            return s;
        case "back": {
            const slot = s.slots[action.slot];
            if (!slot || slot.path.length < 2)
                return s;
            discard(s, slot.child);
            slot.path.pop();
            return s;
        }
        case "open": {
            const resolution = resolveLink(context.index, action.link, action.dir, context);
            const from = action.from !== null && s.slots[action.from] ? action.from : null;
            if (action.from !== null && from === null)
                return s; // the card it came from is gone: nothing
            const root = from !== null ? s.slots[from].root : { key: action.root.key, position: action.root.position };
            const entry = {
                link: action.link, dir: action.dir, resolution,
                cycle: resolution.target ? cycleOf(s, context, root, from, resolution.target) : null,
            };
            const add = (parent) => {
                const id = `s${s.next++}`;
                s.slots[id] = { id, root: { ...root }, parent, path: [entry], child: null };
                if (parent === null)
                    s.roots[peekRootKey(root)] = id;
                else
                    s.slots[parent].child = id;
                return id;
            };
            if (from === null) {
                const rk = peekRootKey(root), old = s.roots[rk] ?? null;
                const again = old !== null && sameTrigger(s.slots[old]?.path[0], action.link, action.dir);
                discard(s, old);
                if (!again)
                    add(null);
                return s;
            }
            const card = s.slots[from];
            if (s.mode === "replace") {
                discard(s, card.child);
                card.path.push(entry);
                return s;
            }
            const below = card.child;
            const again = below !== null && sameTrigger(s.slots[below]?.path[0], action.link, action.dir);
            discard(s, below);
            if (!again)
                add(from);
            return s;
        }
        case "reconcile":
            return reconcile(s, context);
    }
}
/**
 * After the catalog, the Collection or the Tour changed. Idempotent. Nothing changes while there is no article
 * data (loading, error). A chain whose occurrence is gone, or whose occurrence now shows other blocks than the
 * one its first look was opened from (an old group renumbered), is removed; other chains stay. Every look is
 * resolved again for its status and places, but keeps the origin its address expected when it was opened; a
 * look whose target is gone becomes a refusal that says so.
 */
function reconcile(s, context) {
    if (!context.view || context.view.state !== "ready")
        return s;
    for (const [rk, id] of Object.entries(s.roots)) {
        const slot = s.slots[id];
        const blocks = slot ? rootBlocks(context, slot.root) : null;
        const first = slot?.path[0];
        const link = first ? context.index.links[first.link] : undefined;
        const from = first && link ? (first.dir === "out" ? link.from : link.to) : null;
        const fits = blocks !== null && (from === null ? true : blocks.includes(from));
        if (!slot || !fits) {
            discard(s, id);
            delete s.roots[rk];
        }
    }
    for (const slot of Object.values(s.slots)) {
        slot.path = slot.path.map(e => {
            const next = resolveLink(context.index, e.link, e.dir, context);
            if (!next.ok)
                return { ...e, resolution: next };
            if (e.resolution.ok)
                return { ...e, resolution: { ...next, address: e.resolution.address } };
            return { ...e, resolution: next };
        });
    }
    return s;
}
// ---------- kept by the host ----------
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0 && v.length <= 400;
const isRange = (v) => v === null || (isObj(v) && Number.isInteger(v.a) && Number.isInteger(v.b) && v.a >= 1 && v.a <= v.b);
const isProv = (v) => isObj(v) && typeof v.namespace === "string" && (v.sourceId === null || typeof v.sourceId === "string") && typeof v.path === "string"
    && (v.sha === null || (typeof v.sha === "string" && /^[0-9a-f]{40}$/.test(v.sha)));
const isAddress = (v) => isObj(v) && isStr(v.project) && isStr(v.collection) && isStr(v.block) && isRange(v.range) && isProv(v.expected);
const isResolution = (v) => {
    if (!isObj(v) || typeof v.target !== "string")
        return false;
    if (v.ok === false)
        return (v.reason === "missing-block" || v.reason === "provenance-unresolved") && typeof v.message === "string";
    return v.ok === true && isAddress(v.address) && isRange(v.about) && Array.isArray(v.steps)
        && (v.status === "in-article" || v.status === "in-collection" || v.status === "off-collection");
};
/**
 * Read a kept PeekState back. Anything damaged, of another version, or inconsistent (a root or a parent that
 * points nowhere, a chain that loops) gives null, so the pane opens with no looks; it never throws.
 */
export function parsePeekState(raw) {
    try {
        if (!isObj(raw) || raw.v !== 1 || (raw.mode !== "replace" && raw.mode !== "append"))
            return null;
        const ref = raw.ref, source = raw.source;
        if (!isObj(ref) || !isStr(ref.project) || !isStr(ref.collection))
            return null;
        if (!isObj(source) || !(source.kind === "all" || (source.kind === "tour" && isStr(source.tour))))
            return null;
        if (!isObj(raw.slots) || !isObj(raw.roots) || !Number.isInteger(raw.next))
            return null;
        const out = JSON.parse(JSON.stringify(raw));
        for (const [id, slot] of Object.entries(out.slots)) {
            if (!isObj(slot) || slot.id !== id || !isObj(slot.root) || !isStr(slot.root.key))
                return null;
            if (!(slot.root.position === null || (Number.isInteger(slot.root.position) && slot.root.position >= 0)))
                return null;
            if (!(slot.parent === null || (isStr(slot.parent) && out.slots[slot.parent]?.child === id)))
                return null;
            if (!(slot.child === null || (isStr(slot.child) && out.slots[slot.child]?.parent === id)))
                return null;
            if (!Array.isArray(slot.path) || slot.path.length === 0)
                return null;
            for (const e of slot.path) {
                if (!isObj(e) || !isStr(e.link) || (e.dir !== "out" && e.dir !== "in") || !isResolution(e.resolution))
                    return null;
                if (!(e.cycle === null || (isObj(e.cycle) && typeof e.cycle.slot === "string" && Number.isInteger(e.cycle.index))))
                    return null;
            }
            if (slot.parent === null && out.roots[peekRootKey(slot.root)] !== id)
                return null;
            const num = /^s(\d+)$/.exec(id);
            if (num && Number(num[1]) >= out.next)
                return null; // a new card would take this id again
        }
        for (const id of Object.values(out.roots))
            if (!isStr(id) || !out.slots[id] || out.slots[id].parent !== null)
                return null;
        // No loops: walking up from any card reaches a root within as many steps as there are cards.
        const n = Object.keys(out.slots).length;
        for (const slot of Object.values(out.slots)) {
            let at = slot.id;
            for (let k = 0; at !== null; k++) {
                if (k > n)
                    return null;
                at = out.slots[at]?.parent ?? null;
            }
        }
        return out;
    }
    catch {
        return null;
    }
}
