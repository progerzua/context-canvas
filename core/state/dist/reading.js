// The shared contract of reading a Collection: the addresses a reader moves between (a block, a step, one
// target of an old group step), the origin a block address expects of its material, and the state a Sequential
// view hands its host to come back to the same place. Pure: no DOM, no git, no file system.
//
// Origin is fixed when an address is made: `expected` is what the material was when the reader saw it. Whoever
// shows the material later compares that with what it shows now (the full SHA, never the short display stamp)
// and says so when they differ; nothing is matched by file name.
export const SHA_RE = /^[0-9a-f]{40}$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/**
 * The one origin of a block. A git block needs its head's full SHA: without it the result is an error, never a
 * guessed or shortened revision. A folder or inline block has sha null.
 */
export function normalizeProvenance(input) {
    const { ns, origin } = input;
    if (typeof ns !== "string")
        return { ok: false, errors: ["provenance: ns must be a string"] };
    if (origin === undefined || origin === null)
        return { ok: true, value: { namespace: ns, sourceId: null, path: "", sha: null } };
    if (!isObj(origin) || typeof origin.type !== "string")
        return { ok: false, errors: ["provenance: origin without a type"] };
    const path = typeof origin.path === "string" ? origin.path : "";
    switch (origin.type) {
        case "inline":
            return { ok: true, value: { namespace: ns, sourceId: null, path, sha: null } };
        case "dir":
            if (typeof origin.source !== "string")
                return { ok: false, errors: ["provenance: a folder origin without its source"] };
            return { ok: true, value: { namespace: ns, sourceId: origin.source, path, sha: null } };
        case "git": {
            if (typeof origin.source !== "string")
                return { ok: false, errors: ["provenance: a git origin without its source"] };
            if (!path)
                return { ok: false, errors: ["provenance: a git origin without its path"] };
            const sha = input.headSha !== undefined ? input.headSha : origin.sha;
            if (typeof sha !== "string" || !SHA_RE.test(sha)) {
                return { ok: false, errors: [`provenance: ${ns ? `${ns}/` : ""}${origin.source}:${path} — the head did not resolve to a full commit`] };
            }
            return { ok: true, value: { namespace: ns, sourceId: origin.source, path, sha } };
        }
        default:
            return { ok: false, errors: [`provenance: unknown origin type ${JSON.stringify(origin.type)}`] };
    }
}
/**
 * Compare the origin an address expects with the origin of the material shown now (on open, Back and reload).
 * A revision is compared only when the address expects one (git); then the shown material must have the same
 * full SHA. The display stamp plays no part.
 */
export function compareProvenance(expected, actual) {
    const no = (reason) => ({ ok: false, reason });
    if (expected.namespace !== actual.namespace)
        return no("namespace");
    if (expected.sourceId !== actual.sourceId)
        return no("source");
    if (expected.path !== actual.path)
        return no("path");
    if (expected.sha !== null && expected.sha !== actual.sha)
        return no("revision");
    return { ok: true };
}
const LIMIT = 10_000;
const isKey = (v) => typeof v === "string" && v.length > 0 && v.length <= 400;
const isRange = (v) => isObj(v) && Number.isInteger(v.a) && Number.isInteger(v.b) && v.a >= 1 && v.a <= v.b;
/**
 * Read a saved state back (the host keeps it as opaque JSON). Anything damaged or of another version gives null, so the view opens at the top
 * instead of failing; it never throws.
 */
export function parseSequentialState(raw) {
    if (!isObj(raw) || raw.v !== 1)
        return null;
    const ref = raw.ref, source = raw.source;
    if (!isObj(ref) || !isKey(ref.project) || !isKey(ref.collection))
        return null;
    let src;
    if (isObj(source) && source.kind === "all")
        src = { kind: "all" };
    else if (isObj(source) && source.kind === "tour" && isKey(source.tour))
        src = { kind: "tour", tour: source.tour };
    else
        return null;
    if (!(raw.key === null || isKey(raw.key)))
        return null;
    if (typeof raw.offset !== "number" || !Number.isFinite(raw.offset))
        return null;
    if (!Array.isArray(raw.order) || raw.order.length > LIMIT || !raw.order.every(isKey))
        return null;
    let group = null;
    if (raw.group !== null && raw.group !== undefined) {
        const g = raw.group;
        if (!isObj(g) || !Array.isArray(g.targets) || g.targets.length > LIMIT)
            return null;
        const targets = [];
        for (const t of g.targets) {
            if (!isObj(t) || !isKey(t.block) || !(t.range === null || isRange(t.range)))
                return null;
            targets.push({ block: t.block, range: t.range === null ? null : { a: t.range.a, b: t.range.b } });
        }
        group = { targets };
    }
    return {
        v: 1, ref: { project: ref.project, collection: ref.collection }, source: src,
        key: raw.key, offset: raw.offset, order: [...raw.order], group,
    };
}
/** Two group shapes are the same group: the same targets, in the same order, with the same lines. */
export function sameGroup(x, y) {
    return x.targets.length === y.targets.length && x.targets.every((t, i) => {
        const u = y.targets[i];
        return t.block === u.block && (t.range === null ? u.range === null : u.range !== null && t.range.a === u.range.a && t.range.b === u.range.b);
    });
}
