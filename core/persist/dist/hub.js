// The one queue of changes for a folder of projects: every command of the GUI and of the agent (CLI) goes through
// here into the disk store, one at a time. Pure logic: timers come in through Timers, transport is the server's.
//
// Manual priority. While the reader drags a block, the page holds a lease on that canvas. Agent commands for a held
// canvas wait (in order, per agent session) until every lease on it is gone: released after a cancel, after the
// holder's successful move of that block, when the holder's session closes (dispose, disconnect), or when the lease
// times out. Commands of the GUI are never held back, and with no lease the agent acts at once (no page open).
import { canvasKey, fingerprint, validateCommand } from "../../state/dist/commands.js";
const SESSION_RE = /^[\w.:-]{1,80}$/;
export function createHub(store, timers, opts = {}) {
    const ttl = opts.holdTtlMs ?? 15_000;
    const max = opts.holdMaxMs ?? 120_000;
    const leases = new Map();
    const queues = new Map(); // agent session -> its commands, in order
    const inflight = new Map();
    const listeners = new Set();
    let leaseSeq = 0;
    const emit = (e) => { for (const fn of [...listeners])
        fn(e); };
    const heldKeys = () => new Set([...leases.values()].map(l => l.key));
    const isHeld = (key) => [...leases.values()].some(l => l.key === key);
    const targetKey = (raw) => {
        const v = validateCommand(raw);
        if (!v.ok)
            return null;
        const c = v.cmd;
        return "project" in c && "canvas" in c ? canvasKey(c.project, c.canvas) : null;
    };
    /** Run one command now, and tell everyone what changed. */
    const run = (raw, src) => {
        const before = store.getState();
        const outcome = store.commit(raw);
        const after = store.getState();
        for (const [key, c] of Object.entries(after.canvases)) {
            const was = Object.prototype.hasOwnProperty.call(before.canvases, key) ? before.canvases[key] : undefined;
            if (!was || was.rev !== c.rev) {
                const snap = store.getSnapshot(...splitKey(key));
                if (snap)
                    emit({ type: "snapshot", canvas: key, snapshot: snap });
            }
        }
        if (JSON.stringify(before.projects) !== JSON.stringify(after.projects))
            emit({ type: "projects" });
        // The holder's move of its block landed: the drag is over.
        const r = outcome.result;
        if (src.role === "gui" && r.ok && r.kind === "move") {
            for (const l of [...leases.values()])
                if (l.session === src.session && l.key === r.canvas && l.block === r.block)
                    end(l);
        }
        return outcome;
    };
    const drain = () => {
        const held = heldKeys();
        for (const [session, q] of queues) {
            while (q.length) {
                const w = q[0];
                if (held.has(w.key))
                    break; // this session waits in order
                q.shift();
                inflight.delete(w.id);
                w.resolve(run(w.raw, { role: "agent", session }));
            }
            if (!q.length)
                queues.delete(session);
        }
    };
    function end(l) {
        if (!leases.delete(l.id))
            return;
        l.cancelTimer();
        if (!isHeld(l.key))
            emit({ type: "hold", canvas: l.key, held: false });
        drain();
    }
    const submit = (raw, src) => {
        const obj = raw !== null && typeof raw === "object" ? raw : null;
        const id = obj && typeof obj.id === "string" ? obj.id : null;
        const fp = fingerprint(raw);
        // A retry of a command that is still waiting joins it: one application, one answer.
        if (id !== null) {
            const f = inflight.get(id);
            if (f) {
                if (f.fp === fp)
                    return f.promise;
                const kind = obj && typeof obj.kind === "string" ? obj.kind : "unknown";
                return Promise.resolve({ result: { ok: false, kind: kind, id, reason: "id-reused", message: `the id ${id} is already used by a waiting command` }, snapshot: null });
            }
        }
        const key = targetKey(raw);
        const q = queues.get(src.session);
        const mustWait = src.role === "agent" && id !== null && ((key !== null && isHeld(key)) || (q !== undefined && q.length > 0));
        if (!mustWait)
            return Promise.resolve(run(raw, src));
        const promise = new Promise(resolve => {
            const w = { raw, key: key ?? "", session: src.session, resolve, id: id, fp };
            if (q)
                q.push(w);
            else
                queues.set(src.session, [w]);
        });
        inflight.set(id, { fp, promise });
        return promise;
    };
    const hold = (project, canvas, block, session) => {
        if (!SESSION_RE.test(session) || typeof block !== "string" || !block)
            return { ok: false, reason: "bad-request", message: "a hold needs a session and a block" };
        if (!store.getSnapshot(project, canvas))
            return { ok: false, reason: "unknown-canvas", message: `no canvas ${canvasKey(project, canvas)}` };
        const key = canvasKey(project, canvas);
        const now = timers.now();
        const mine = [...leases.values()].find(l => l.session === session && l.key === key && l.block === block);
        const started = mine ? mine.started : now;
        const expiresAt = Math.min(now + ttl, started + max);
        if (mine)
            mine.cancelTimer();
        const id = mine ? mine.id : `lease-${++leaseSeq}`;
        const wasHeld = isHeld(key);
        const lease = { id, key, block, session, started, expiresAt, cancelTimer: () => { } };
        lease.cancelTimer = timers.after(Math.max(0, expiresAt - now), () => end(lease));
        leases.set(id, lease);
        if (!wasHeld)
            emit({ type: "hold", canvas: key, held: true });
        return { ok: true, lease: id, expiresAt };
    };
    const release = (leaseId, session) => {
        const l = leases.get(leaseId);
        if (!l || l.session !== session)
            return false;
        end(l);
        return true;
    };
    const closeSession = (session) => {
        for (const l of [...leases.values()])
            if (l.session === session)
                end(l);
    };
    const importBlock = (raw) => {
        const r = store.importBlock(raw);
        if (r.ok)
            emit({ type: "catalog", project: r.project, block: r.block });
        return r;
    };
    return {
        submit,
        importBlock,
        hold,
        release,
        closeSession,
        subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
        status(project, canvas) {
            const key = canvasKey(project, canvas);
            let waiting = 0;
            for (const q of queues.values())
                waiting += q.filter(w => w.key === key).length;
            return { leases: [...leases.values()].filter(l => l.key === key).length, waiting };
        },
    };
}
function splitKey(key) {
    const i = key.indexOf("~");
    return [key.slice(0, i), key.slice(i + 1)];
}
