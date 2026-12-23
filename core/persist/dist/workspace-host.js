// Several Spatial Views of one server Project. DOM-free: fetching, ports and mounting come in through deps.
// The page binds this to mountTilingHost. One project is on screen. Each pane has its own port and camera key.
//
// A switch of Project takes a generation number before its fetch. A later switch invalidates it, on success and
// on failure, so an answer that arrives late never replaces the project the reader already moved to.
// Remounting after a catalog change keeps each pane's port: the pane is disposed first (that flushes a pin
// draft through the port) and the same port is handed to the new pane. Closing a pane disposes the pane, then
// its port, and leaves every other pane's port alone.
/**
 * Wrap a pane so its own dispose (pin-draft flush, unsubscribe) runs before the host drops the port.
 * A second dispose is a no-op, so a retained remount cannot drop the port by disposing twice.
 */
export function bindPaneDispose(pane, paneId, host) {
    const dispose = pane.dispose.bind(pane);
    let done = false;
    pane.dispose = () => {
        if (done)
            return;
        done = true;
        dispose();
        host.afterPaneDisposed(paneId);
    };
    return pane;
}
export function createWorkspaceHost(deps) {
    let epoch = 0;
    let pageEpoch = 0;
    const cache = new Map();
    const slots = new Map();
    const sayError = (error, prefix) => {
        const details = error.details;
        const message = error instanceof Error ? error.message : String(error);
        deps.say(`${prefix}${message}${Array.isArray(details) ? "\n" + details.join("\n") : ""}`);
    };
    const startSwitch = () => {
        pageEpoch += 1;
        return ++epoch;
    };
    const finishSwitch = async (ticket, project) => {
        if (ticket !== epoch)
            return { ok: false };
        let page;
        try {
            page = await deps.fetchPage(project);
        }
        catch (error) {
            if (ticket !== epoch)
                return { ok: false };
            sayError(error, "Сторінку проєкту не зібрано: ");
            return { ok: false };
        }
        if (ticket !== epoch)
            return { ok: false };
        cache.set(project, page.data);
        return { ok: true, data: page.data };
    };
    const remountProject = async (project, rebuild) => {
        const switchTicket = epoch;
        const pageTicket = ++pageEpoch;
        let page;
        try {
            page = await deps.fetchPage(project);
        }
        catch (error) {
            if (switchTicket !== epoch || pageTicket !== pageEpoch)
                return false;
            sayError(error, "Новий стан не показано: ");
            return false;
        }
        if (switchTicket !== epoch || pageTicket !== pageEpoch)
            return false;
        cache.set(project, page.data);
        for (const slot of slots.values()) {
            if (slot.project === project && slot.alive)
                slot.retain = true;
        }
        try {
            rebuild();
            return true;
        }
        finally {
            // A retained dispose leaves the slot alive with no pane, so the port can be reused.
            // Anything rebuild did not mount again (a leaf gone from the tree, or a throw halfway)
            // must drop that port here, or the canvas stays on the event stream forever.
            for (const [paneId, slot] of [...slots]) {
                if (slot.project !== project || !slot.alive || slot.pane !== null)
                    continue;
                slot.alive = false;
                slot.retain = false;
                slots.delete(paneId);
                slot.port.dispose();
            }
            for (const slot of slots.values()) {
                if (slot.project === project)
                    slot.retain = false;
            }
        }
    };
    const cached = (project) => (cache.has(project) ? cache.get(project) ?? null : null);
    const adopt = (paneId, project, canvas) => {
        if (!cache.has(project))
            return null;
        const data = cache.get(project);
        const prev = slots.get(paneId);
        if (prev && prev.alive && prev.project === project && prev.canvas === canvas) {
            return { port: prev.port, viewKey: prev.viewKey, data };
        }
        if (prev?.alive) {
            prev.alive = false;
            slots.delete(paneId);
            prev.port.dispose();
        }
        const port = deps.forCanvas(project, canvas);
        const viewKey = deps.viewKey(project, canvas, paneId);
        slots.set(paneId, { project, canvas, port, viewKey, pane: null, retain: false, alive: true });
        return { port, viewKey, data };
    };
    const track = (paneId, pane) => {
        const slot = slots.get(paneId);
        if (slot && slot.alive)
            slot.pane = pane;
    };
    const afterPaneDisposed = (paneId) => {
        const slot = slots.get(paneId);
        if (!slot || !slot.alive)
            return;
        if (slot.retain) {
            slot.retain = false;
            slot.pane = null;
            return;
        }
        slot.alive = false;
        slot.pane = null;
        slots.delete(paneId);
        slot.port.dispose();
    };
    return {
        startSwitch,
        finishSwitch,
        remountProject,
        cached,
        adopt,
        track,
        afterPaneDisposed,
        viewKeyOf: paneId => slots.get(paneId)?.viewKey ?? null,
        portOf: paneId => {
            const slot = slots.get(paneId);
            return slot && slot.alive ? slot.port : null;
        },
        paneOf: paneId => {
            const slot = slots.get(paneId);
            return slot && slot.alive ? slot.pane : null;
        },
    };
}
