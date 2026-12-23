const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isSnapshot = (v) => isObj(v) && Number.isInteger(v.rev) && isObj(v.placements) && Array.isArray(v.pins);
const isOutcome = (v) => isObj(v) && isObj(v.result) && typeof v.result.ok === "boolean" && (v.snapshot === null || isSnapshot(v.snapshot));
export function createServerClient(opts) {
    const { transport, timers, session } = opts;
    const backoff = opts.backoff ?? (n => Math.min(5000, 250 * 2 ** (n - 1)));
    const disposedError = opts.disposedError ?? ((id) => Object.assign(new Error("canvas state port was disposed while awaiting command result"), { code: "port-disposed", commandId: id }));
    const canvases = new Map();
    const statusFns = new Set();
    const projectFns = new Set();
    const catalogFns = new Set();
    const resetFns = new Set();
    let st = { connected: false, pending: 0, lastError: null };
    let disposed = false;
    let closeStream = null;
    let cancelReopen = null;
    let streamFailures = 0;
    const setStatus = (patch) => {
        st = { ...st, ...patch };
        for (const fn of [...statusFns])
            fn(st);
    };
    const accept = (e, snap) => {
        if (e.confirmed && snap.rev <= e.confirmed.rev)
            return;
        e.confirmed = snap;
        e.readyResolve(snap);
        for (const fn of [...e.listeners])
            fn(snap);
    };
    // ── the event stream ──
    const openStream = () => {
        closeStream?.();
        closeStream = null;
        cancelReopen?.();
        cancelReopen = null;
        if (disposed || !canvases.size) {
            setStatus({ connected: false });
            return;
        }
        const q = [["session", session], ...[...canvases.keys()].map(k => ["canvas", k])].map(([k, v]) => `${k}=${encodeURIComponent(v ?? "")}`).join("&");
        let gone = false;
        const close = transport.events(q, {
            open() {
                if (gone)
                    return;
                streamFailures = 0;
                for (const e of canvases.values())
                    e.resync = true;
                setStatus({ connected: true });
            },
            message(event, data) {
                if (gone || !isObj(data))
                    return;
                if (event === "snapshot" && typeof data.canvas === "string" && isSnapshot(data.snapshot)) {
                    const e = canvases.get(data.canvas);
                    if (e && e.resync) {
                        e.resync = false;
                        const held = e.confirmed, snap = data.snapshot;
                        if (held && (snap.rev < held.rev || (snap.rev === held.rev && JSON.stringify(snap) !== JSON.stringify(held)))) {
                            e.confirmed = snap;
                            const i = e.key.indexOf("~");
                            for (const fn of [...resetFns])
                                fn(e.key.slice(0, i), e.key.slice(i + 1));
                            return;
                        }
                    }
                    if (e)
                        accept(e, data.snapshot);
                }
                else if (event === "projects")
                    for (const fn of [...projectFns])
                        fn();
                else if (event === "catalog" && typeof data.project === "string" && typeof data.block === "string") {
                    for (const fn of [...catalogFns])
                        fn(data.project, data.block);
                }
            },
            error() {
                if (gone)
                    return;
                gone = true;
                closeStream = null;
                setStatus({ connected: false, lastError: "no connection to the server" });
                if (!disposed)
                    cancelReopen = timers.after(backoff(++streamFailures), openStream);
            },
        });
        closeStream = () => { gone = true; close(); };
    };
    // ── commands: sent until answered, the same id each time ──
    const post = (path, body) => new Promise((resolve, reject) => {
        let tries = 0;
        const attempt = () => {
            transport.post(path, body).then(r => {
                if (r.status >= 500)
                    return retry(`server error ${r.status}`);
                if (r.status !== 200)
                    return reject(new Error(isObj(r.body) && typeof r.body.error === "string" ? r.body.error : `HTTP ${r.status}`));
                resolve(r.body);
            }, err => retry(err instanceof Error ? err.message : String(err)));
        };
        const retry = (why) => {
            setStatus({ lastError: why });
            if (disposed)
                return reject(new Error(why));
            timers.after(backoff(++tries), attempt);
        };
        attempt();
    });
    const forCanvas = (project, canvas) => {
        const key = `${project}~${canvas}`;
        let e = canvases.get(key);
        const isNew = !e;
        if (!e) {
            let readyResolve = () => { };
            const ready = new Promise(r => { readyResolve = r; });
            e = { key, confirmed: null, listeners: new Set(), readyResolve, ready, ports: 0, resync: true };
            canvases.set(key, e);
        }
        const entry = e;
        entry.ports++;
        if (isNew)
            openStream();
        const mine = new Set();
        const waiters = new Set();
        let sent = Promise.resolve(); // settles when every command sent so far is answered
        let portDisposed = false;
        return {
            projectId: project,
            canvasId: canvas,
            getSnapshot: () => entry.confirmed,
            ready: entry.ready,
            subscribe(fn) {
                if (portDisposed)
                    return () => { };
                entry.listeners.add(fn);
                mine.add(fn);
                return () => { entry.listeners.delete(fn); mine.delete(fn); };
            },
            send(cmd) {
                if (portDisposed)
                    return Promise.reject(disposedError(cmd.id));
                setStatus({ pending: st.pending + 1 });
                // Once handed to the client, the command is sent until answered, even if this port is disposed meanwhile.
                const answer = post("/api/cmd", { cmd, role: "gui", session }).then(body => {
                    setStatus({ pending: st.pending - 1 });
                    if (!isOutcome(body))
                        throw new Error("the server sent an answer of unknown shape");
                    const r = body.result;
                    if (!r.ok && r.reason === "storage")
                        setStatus({ lastError: r.message });
                    else
                        setStatus({ lastError: null });
                    if (body.snapshot)
                        accept(entry, body.snapshot);
                    return body;
                }, err => { setStatus({ pending: st.pending - 1 }); throw err; });
                // Only the moment matters, not the answers: the chain keeps no outcome (it would grow with every command).
                sent = Promise.all([sent, answer]).then(() => { }, () => { });
                return new Promise((resolve, reject) => {
                    const w = { id: cmd.id, reject };
                    waiters.add(w);
                    answer.then(o => { if (waiters.delete(w))
                        resolve(o); }, err => { if (waiters.delete(w))
                        reject(err instanceof Error ? err : new Error(String(err))); });
                });
            },
            hold(block) {
                let released = false;
                let cancelRenew = null;
                let lease = null;
                const free = (id) => {
                    // Release after the reader's own commands are answered: the drop lands first.
                    sent.then(() => { post("/api/release", { lease: id, session }).catch(() => { }); });
                };
                const take = () => {
                    if (released)
                        return;
                    post("/api/hold", { project, canvas, block, session }).then(body => {
                        if (!isObj(body) || body.ok !== true || typeof body.lease !== "string")
                            return;
                        // The gesture ended before the lease came back: give it up at once instead of leaving it to the TTL.
                        if (released) {
                            free(body.lease);
                            return;
                        }
                        lease = body.lease;
                        const left = typeof body.expiresAt === "number" ? body.expiresAt - Date.now() : 15_000;
                        cancelRenew = timers.after(Math.max(500, left / 2), take);
                    }, () => { });
                };
                take();
                return () => {
                    if (released)
                        return;
                    released = true;
                    cancelRenew?.();
                    if (lease)
                        free(lease);
                };
            },
            dispose() {
                if (portDisposed)
                    return;
                portDisposed = true;
                for (const fn of mine)
                    entry.listeners.delete(fn);
                mine.clear();
                for (const w of [...waiters]) {
                    waiters.delete(w);
                    w.reject(disposedError(w.id));
                }
                if (--entry.ports === 0) {
                    canvases.delete(key);
                    openStream();
                }
            },
        };
    };
    return {
        forCanvas,
        status: () => st,
        onStatus(fn) { statusFns.add(fn); return () => { statusFns.delete(fn); }; },
        onProjects(fn) { projectFns.add(fn); return () => { projectFns.delete(fn); }; },
        onCatalog(fn) { catalogFns.add(fn); return () => { catalogFns.delete(fn); }; },
        onReset(fn) { resetFns.add(fn); return () => { resetFns.delete(fn); }; },
        dispose() {
            if (disposed)
                return;
            disposed = true;
            closeStream?.();
            cancelReopen?.();
            transport.post("/api/close", { session }).catch(() => { });
            setStatus({ connected: false });
        },
    };
}
