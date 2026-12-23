// Sequential View: a Collection read as an article, one item after another at its natural size. The article owns
// its captions, groups, the reading source picker and the reading place; the material of each target is mounted
// by the host's material component (core/frontend/pure/material.ts), and "open beside" hands the target's address
// to the host. The projection and the anchor rules are pure (core/state/sequence.ts, pure/reading-anchor.ts).
//
// The host gives: the data (update), the material component and its payloads, where to open an address, and a
// place to keep the article's state per source (saveState / loadState). The article never writes to a project.

import type { Collection, CollectionRef } from "../state/dist/collection.js";
import type { BlockAddress, ReadingSource, SequentialState } from "../state/dist/reading.js";
import { parseSequentialState } from "../state/dist/reading.js";
import type { ProvenanceIndex, ReadingItem, ReadingTarget, ReadingView } from "../state/dist/sequence.js";
import { captureState, errorView, loadingView, projectReading, restoreAnchor, sourceKey, sourcesOf } from "../state/dist/sequence.js";
import { emptyPeek, linksOf, parsePeekState, peekRootKey, reducePeek } from "../state/dist/links.js";
import type { LinkIndex, LinkLists, PeekAction, PeekState, Resolution } from "../state/dist/links.js";
import type { MaterialHandle, MaterialPayload, MountMaterial } from "./pure/material.js";
import { Restore, SCROLL_KEYS, visibleAnchor } from "./pure/reading-anchor.js";
import type { ItemBox } from "./pure/reading-anchor.js";

export interface ArticleHost {
  mountMaterial: MountMaterial;
  /** The checked material of an address, or why it is unavailable. The signal aborts when it is no longer needed. */
  loadMaterial(address: BlockAddress, signal: AbortSignal): Promise<MaterialPayload>;
  /** "Open beside": the host shows this exact target in another pane. */
  open(address: BlockAddress): void;
  /** Ask which compatible pane should show this address. Esc leaves every pane as it was. */
  choosePane?(address: BlockAddress, trigger: HTMLElement): void;
  /** Keep this state (opaque JSON) for the pane, project, collection and its source. */
  saveState(state: SequentialState): void;
  /** What saveState got last for this source, if anything. */
  loadState(source: ReadingSource): unknown;
  /** The project's link index from the page, or null when that page is not loaded. */
  linkIndex?(): LinkIndex | null;
  /** The looks kept for this reading source, if any. A damaged record is ignored. */
  loadPeek?(source: ReadingSource): unknown;
  /** Keep the looks of this source. The article does not write them anywhere else. */
  savePeek?(state: PeekState): void;
  /** One mode for the whole workspace. It applies to the next look in any source. */
  peekMode?(): "replace" | "append";
  setPeekMode?(mode: "replace" | "append"): void;
  /** The block's own name, beside its id on a card. */
  blockName?(gid: string): string;
}

export type ArticleInput =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; collection: Collection; provenance: ProvenanceIndex };

export interface ArticleHandle {
  /** New data: the reading place is kept across it (the same item at the same offset, or the agreed fallback). */
  update(input: ArticleInput): void;
  /** The state to keep for a remount or a reload. */
  getState(): SequentialState;
  /** Release listeners, observers, material mounts and nodes. A second call does nothing. */
  dispose(): void;
}

interface LiveTarget { json: string; handle: MaterialHandle | null; abort: AbortController | null; el: HTMLElement; payload: MaterialPayload }
interface LiveItem { item: ReadingItem; el: HTMLElement; targets: LiveTarget[] }

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const lines = (t: ReadingTarget) => (t.range ? (t.range.a === t.range.b ? `${t.range.a}` : `${t.range.a}–${t.range.b}`) : "");

/**
 * Mount an article into container (the panel the host gave; the article scrolls inside it). initial: the state the
 * host kept for this pane (any JSON; damaged or missing opens "all" at the top).
 */
export function mountArticle(container: HTMLElement, ref: CollectionRef, initial: unknown, host: ArticleHost): ArticleHandle {
  const saved0 = parseSequentialState(initial);
  let source: ReadingSource = saved0 && saved0.ref.project === ref.project && saved0.ref.collection === ref.collection ? saved0.source : { kind: "all" };
  let pendingSaved: SequentialState | null = saved0 && sourceKey(saved0.source) === sourceKey(source) ? saved0 : null;
  let input: ArticleInput = { state: "loading" };
  let view: ReadingView = loadingView(ref, source);
  let disposed = false;
  let restore: Restore | null = null;
  let lastResize = 0;
  let pending = 0;
  let saveTimer = 0;
  const live = new Map<string, LiveItem>();
  let peek: PeekState = emptyPeek(ref, source);
  let peekSource = "";
  const peekEls = new Map<string, HTMLElement>();
  const peekLive = new Map<string, { abort: AbortController | null; handle: MaterialHandle | null }>();
  const triggers = new Map<string, HTMLElement>();
  const expandedCycles = new Set<string>();

  // ---------- skeleton ----------
  const root = h("section", "sq-article");
  root.setAttribute("aria-label", "Послідовне читання");
  const head = h("header", "sq-head");
  const label = h("label", "sq-source");
  const labelText = h("span", "sq-source-label", "Джерело");
  const picker = h("select", "sq-source-select");
  label.append(labelText, picker);
  const title = h("h2", "sq-title");
  const notice = h("p", "sq-notice");
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");
  const modeBox = h("div", "sq-mode");
  modeBox.setAttribute("role", "group");
  modeBox.setAttribute("aria-label", "Переходи з відкритого матеріалу");
  const modeReplace = h("button", "sq-mode-btn", "Замінювати");
  const modeAppend = h("button", "sq-mode-btn", "Додавати нижче");
  modeReplace.type = "button";
  modeAppend.type = "button";
  modeBox.append(modeReplace, modeAppend);
  head.append(label, modeBox, title, notice);
  const body = h("div", "sq-body");
  const list = h("ol", "sq-items");
  const status = h("p", "sq-status");
  body.append(status, list);
  root.append(head, body);
  container.append(root);

  // ---------- reading place ----------
  const boxes = (): ItemBox[] => {
    const base = list.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
    const top0 = list.getBoundingClientRect().top;
    return [...live.values()].map(l => {
      const r = l.el.getBoundingClientRect();
      return { key: l.item.key, top: base + (r.top - top0), height: r.height };
    });
  };
  const place = () => visibleAnchor(boxes(), body.scrollTop);
  const stateNow = (): SequentialState => {
    if (restore && !restore.finished && view.state === "ready") return captureState(view, restore.key, restore.offset);
    const p = place();
    return captureState(view, p?.key ?? null, p?.offset ?? 0);
  };
  const saveSoon = () => {
    if (saveTimer) return;
    saveTimer = window.setTimeout(() => { saveTimer = 0; if (!disposed && view.state === "ready") host.saveState(stateNow()); }, 250);
  };
  const runRestore = () => {
    if (!restore || restore.finished || disposed) return;
    const key = restore.key;
    const box = key === null ? null : boxes().find(b => b.key === key) ?? null;
    const step = restore.step({
      top: box ? box.top : null, scrollHeight: body.scrollHeight, clientHeight: body.clientHeight,
      scrollTop: body.scrollTop, pending, quietFor: performance.now() - lastResize,
    });
    if (step.kind === "scroll") { body.scrollTop = step.to; requestAnimationFrame(runRestore); }
    else if (step.kind === "wait") window.setTimeout(runRestore, 120);
    else if (step.reason !== "reader") saveSoon();
  };
  const readerMoved = () => { if (restore && !restore.finished) restore.reader(); };
  // A scroll event alone does not say who moved: the browser also clamps the article's own scrolling while
  // material loads. Only the reader's input (wheel, touch, pointer, scrolling keys) stops a restoration.
  const onScroll = () => saveSoon();
  const onKey = (e: KeyboardEvent) => { if (SCROLL_KEYS.has(e.key) && e.target === body) readerMoved(); };
  body.tabIndex = 0;
  body.addEventListener("scroll", onScroll, { passive: true });
  body.addEventListener("wheel", readerMoved, { passive: true });
  body.addEventListener("touchstart", readerMoved, { passive: true });
  body.addEventListener("pointerdown", readerMoved);
  body.addEventListener("keydown", onKey);
  const resized = new ResizeObserver(() => { lastResize = performance.now(); runRestore(); });
  resized.observe(list);
  resized.observe(body);

  // ---------- items ----------
  const dropTarget = (t: LiveTarget) => {
    t.abort?.abort();
    if (t.abort) pending = Math.max(0, pending - 1);
    t.abort = null;
    t.handle?.dispose();
    t.handle = null;
  };
  const dropItem = (l: LiveItem) => { l.targets.forEach(dropTarget); l.el.remove(); };
  const navigate = (a: BlockAddress) => host.open(a);

  // linksOf already drops see chips. articleBlocks are the blocks this article shows, so a member that
  // is not in the current tour is "in-collection", not "in-article".
  const listsFor = (block: string): LinkLists | null => {
    const index = host.linkIndex?.() ?? null;
    if (!index || input.state !== "ready" || view.state !== "ready") return null;
    const members = input.collection.members.map((m) => m.block);
    const articleBlocks: string[] = [];
    const seen = new Set<string>();
    for (const item of view.items) for (const target of item.targets) {
      if (seen.has(target.block)) continue;
      seen.add(target.block);
      articleBlocks.push(target.block);
    }
    return linksOf(index, block, { members, articleBlocks });
  };

  function targetEl(t: ReadingTarget, grouped: boolean): LiveTarget {
    const el = h("div", `sq-target sq-${t.status}`);
    const line = h("div", "sq-target-head");
    const name = h("span", "sq-target-name", t.block + (t.range ? `:${lines(t)}` : ""));
    line.append(name);
    if (grouped) {
      name.setAttribute("data-position", String(t.position + 1));
      el.setAttribute("data-root-position", String(t.position));
    }
    const lt: LiveTarget = { json: JSON.stringify(t), handle: null, abort: null, el, payload: { status: "loading" } };
    if (t.status === "on") {
      const btn = h("button", "sq-open", "Відкрити поруч");
      btn.type = "button";
      btn.setAttribute("aria-label", `Відкрити поруч ${t.block}${t.range ? `, рядки ${lines(t)}` : ""}`);
      btn.addEventListener("click", () => host.open(t.address));
      line.append(btn);
      el.append(line);
      const mat = h("div", "sq-material");
      mat.dataset.block = t.block;
      el.append(mat);
      const loading: MaterialPayload = { status: "loading" };
      lt.payload = loading;
      lt.handle = host.mountMaterial(mat, t.address, loading, "compact", navigate, listsFor(t.block));
      const abort = new AbortController();
      lt.abort = abort;
      pending++;
      host.loadMaterial(t.address, abort.signal).then(
        p => { if (lt.abort === abort) { lt.abort = null; pending--; lt.payload = p; lt.handle?.update(t.address, p, "compact", navigate, listsFor(t.block)); lastResize = performance.now(); runRestore(); } },
        e => {
          if (lt.abort !== abort) return;
          lt.abort = null; pending--;
          const failed: MaterialPayload = { status: "unavailable", reason: "unavailable-address", message: String(e && (e as Error).message || e) };
          lt.payload = failed;
          lt.handle?.update(t.address, failed, "compact", navigate, listsFor(t.block));
          runRestore();
        },
      );
    } else {
      el.append(line, h("p", "sq-why", t.message));
    }
    return lt;
  }

  /** Put children in this order, moving only the nodes that are out of place (a moved iframe would reload). */
  const order = (parent: Element, nodes: readonly Element[]) => {
    nodes.forEach((n, i) => { if (parent.children[i] !== n) parent.insertBefore(n, parent.children[i] ?? null); });
    while (parent.children.length > nodes.length) parent.lastElementChild!.remove();
  };

  function itemEl(item: ReadingItem, old: LiveItem | undefined): LiveItem {
    const el = old?.el ?? h("li", "sq-item");
    el.tabIndex = -1;
    el.dataset.key = item.key;
    let meta = el.querySelector<HTMLElement>(":scope > .sq-meta");
    let box = el.querySelector<HTMLElement>(":scope > .sq-targets");
    if (!meta || !box) {
      meta = h("div", "sq-meta");
      box = h("div", "sq-targets");
      el.replaceChildren(meta, box);
    }
    const hd = h("h3", "sq-item-title");
    hd.append(h("span", "sq-n", `${item.n}.`), document.createTextNode(" " + (item.title || item.key)));
    meta.replaceChildren(hd);
    if (item.caption) meta.append(h("p", "sq-caption", item.caption));
    if (item.note) meta.append(h("p", "sq-note", item.note));
    const grouped = item.kind === "group";
    box.classList.toggle("sq-group", grouped);
    const kept = new Map((old?.targets ?? []).map(t => [t.json, t]));
    const targets = item.targets.map(t => {
      const json = JSON.stringify(t);
      const same = kept.get(json);
      if (same) { kept.delete(json); return same; }
      return targetEl(t, grouped);
    });
    kept.forEach(dropTarget);
    order(box, targets.map(t => t.el));
    return { item, el, targets };
  }

  // ---------- rendering ----------
  function renderPicker() {
    picker.replaceChildren();
    const choices = input.state === "ready" ? sourcesOf(input.collection) : [{ source: { kind: "all" } as ReadingSource, title: "Усі блоки", steps: 0 }];
    let found = false;
    for (const c of choices) {
      const o = h("option", "", c.steps ? `${c.title} · ${c.steps}` : c.title);
      o.value = sourceKey(c.source);
      if (sourceKey(c.source) === sourceKey(source)) { o.selected = true; found = true; }
      picker.append(o);
    }
    if (!found && source.kind === "tour") {
      // The chosen tour is not readable now: it stays chosen and says so; never another article in its place.
      const o = h("option", "", `${source.tour} · недоступний`);
      o.value = sourceKey(source);
      o.selected = true;
      picker.append(o);
    }
  }

  const peekContext = () => {
    const index = host.linkIndex?.() ?? null;
    if (!index || input.state !== "ready" || view.state !== "ready") return null;
    return {
      index,
      ref,
      members: input.collection.members.map((m) => m.block),
      provenance: input.provenance,
      view,
    };
  };
  const modeNow = (): "replace" | "append" => (view.state === "ready" ? peek.mode : host.peekMode?.() ?? "append");
  const paintMode = () => {
    const mode = modeNow();
    modeReplace.setAttribute("aria-pressed", String(mode === "replace"));
    modeAppend.setAttribute("aria-pressed", String(mode === "append"));
  };
  const dropPeek = (id: string) => {
    const mounted = peekLive.get(id);
    if (mounted) {
      mounted.abort?.abort();
      mounted.handle?.dispose();
      peekLive.delete(id);
    }
    peekEls.get(id)?.remove();
    peekEls.delete(id);
  };
  const clearPeeks = () => {
    for (const id of [...peekLive.keys(), ...peekEls.keys()]) dropPeek(id);
    triggers.clear();
  };
  const syncPeek = () => {
    const key = sourceKey(source);
    if (peekSource === key) return;
    const parsed = parsePeekState(host.loadPeek?.(source));
    const same = parsed !== null && parsed.ref.project === ref.project && parsed.ref.collection === ref.collection
      && sourceKey(parsed.source) === key;
    peek = same ? parsed : emptyPeek(ref, source);
    peekSource = key;
  };
  const shownOf = (id: string) => {
    const slot = peek.slots[id];
    return slot ? slot.path[slot.path.length - 1] : undefined;
  };
  const reveal = (el: HTMLElement | undefined) => {
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const pane = body.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    if (box.top >= pane.top + 8 && box.bottom <= pane.bottom - 8) return;
    el.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  };
  const jumpTo = (key: string) => {
    const el = list.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
    if (!el) return;
    reveal(el);
    el.focus({ preventScroll: true });
  };
  const cycleWhere = (id: string, cycle: { slot: string }): string => {
    if (!cycle.slot) {
      const slot = peek.slots[id];
      const item = slot ? live.get(slot.root.key)?.item : undefined;
      return item?.title || item?.key || "у статті";
    }
    const other = shownOf(cycle.slot);
    if (!other?.resolution.ok) return "вище";
    const name = host.blockName?.(other.resolution.target) || "";
    return name ? `${other.resolution.target} · ${name}` : other.resolution.target;
  };
  const openerFor = (id: string): HTMLElement | null => {
    const slot = peek.slots[id];
    const opener = slot?.path[0];
    if (!slot || !opener) return null;
    const parent = slot.parent === null ? live.get(slot.root.key)?.el : peekEls.get(slot.parent);
    return parent?.querySelector<HTMLElement>(`[data-link="${CSS.escape(opener.link)}"][data-dir="${opener.dir}"]`) ?? null;
  };
  const focusReturn = (id: string, trigger?: HTMLElement | null) => {
    (trigger ?? openerFor(id))?.focus({ preventScroll: true });
  };
  function peekCard(id: string): HTMLElement {
    const slot = peek.slots[id];
    const shown = shownOf(id);
    const fresh = h("article", "sq-peek");
    fresh.dataset.peek = id;
    fresh.tabIndex = -1;
    if (!slot || !shown) return fresh;
    const row = h("div", "sq-peek-row");
    if (slot.path.length > 1) {
      const back = h("button", "sq-peek-btn", "Назад");
      back.type = "button";
      back.dataset.peekAction = "back";
      row.append(back);
    }
    const resolution: Resolution = shown.resolution;
    if (resolution.ok && resolution.steps.length > 0 && !shown.cycle) {
      const jump = h("button", "sq-peek-btn", "До кроку");
      jump.type = "button";
      jump.dataset.peekAction = "jump";
      row.append(jump);
    }
    if (resolution.ok && !shown.cycle) {
      const beside = h("button", "sq-peek-btn", "У панель");
      beside.type = "button";
      beside.dataset.peekAction = "beside";
      row.append(beside);
    }
    const close = h("button", "sq-peek-btn", "Закрити");
    close.type = "button";
    close.dataset.peekAction = "close";
    row.append(close);
    fresh.append(row);
    if (resolution.ok && !shown.cycle && !resolution.go && resolution.steps.length > 1) {
      const pick = h("div", "sq-peek-pick");
      pick.hidden = true;
      for (const step of resolution.steps) {
        const occ = step.step?.occurrence || step.key;
        const choice = h("button", "sq-peek-btn", step.title && step.title !== occ ? `${step.title} · ${occ}` : (step.title || occ));
        choice.type = "button";
        choice.dataset.stepKey = step.key;
        pick.append(choice);
      }
      fresh.append(pick);
    }
    if (shown.cycle) {
      const where = cycleWhere(id, shown.cycle);
      fresh.append(h("p", "sq-peek-note", `Вже показано вище: ${where}`));
      if (resolution.ok && resolution.about) {
        const span = resolution.about.a === resolution.about.b ? String(resolution.about.a) : `${resolution.about.a}–${resolution.about.b}`;
        fresh.append(h("p", "sq-peek-about", `рядки ${span} цього блока`));
      }
      const again = h("div", "sq-peek-row");
      const revealBtn = h("button", "sq-peek-btn", "Показати там");
      revealBtn.type = "button";
      revealBtn.dataset.peekAction = "reveal";
      const openHere = h("button", "sq-peek-btn", "Відкрити тут");
      openHere.type = "button";
      openHere.dataset.peekAction = "expand";
      again.append(revealBtn, openHere);
      fresh.append(again);
      if (!expandedCycles.has(id)) return fresh;
    }
    if (!resolution.ok) {
      fresh.append(h("p", "sq-peek-note", resolution.message));
      return fresh;
    }
    const blockName = host.blockName?.(resolution.target) || "";
    fresh.append(h("h3", "sq-peek-title", blockName ? `${resolution.target} · ${blockName}` : resolution.target));
    if (resolution.note) fresh.append(h("p", "sq-peek-note", resolution.note));
    if (resolution.about) {
      const span = resolution.about.a === resolution.about.b ? String(resolution.about.a) : `${resolution.about.a}–${resolution.about.b}`;
      fresh.append(h("p", "sq-peek-about", `рядки ${span} цього блока`));
    }
    const mat = h("div", "sq-material");
    mat.dataset.block = resolution.target;
    fresh.append(mat);
    const loading: MaterialPayload = { status: "loading" };
    const handle = host.mountMaterial(mat, resolution.address, loading, "compact", navigate, listsFor(resolution.target));
    const abort = new AbortController();
    peekLive.set(id, { abort, handle });
    host.loadMaterial(resolution.address, abort.signal).then(
      (payload) => {
        if (peekLive.get(id)?.abort !== abort) return;
        handle.update(resolution.address, payload, "compact", navigate, listsFor(resolution.target));
      },
      (error: unknown) => {
        if (peekLive.get(id)?.abort !== abort) return;
        const failed: MaterialPayload = {
          status: "unavailable",
          reason: "unavailable-address",
          message: String(error && (error as Error).message || error),
        };
        handle.update(resolution.address, failed, "compact", navigate, listsFor(resolution.target));
      },
    );
    return fresh;
  }
  function paintPeeks() {
    const seen = new Set<string>();
    for (const item of live.values()) {
      let box = item.el.querySelector<HTMLElement>(":scope > .sq-peeks");
      if (!box) {
        box = h("div", "sq-peeks");
        item.el.append(box);
      }
      const roots = item.item.kind === "group"
        ? item.item.targets.map((target) => ({ key: item.item.key, position: target.position }))
        : [{ key: item.item.key, position: null }];
      const nodes: HTMLElement[] = [];
      for (const root of roots) {
        let at: string | null = peek.roots[peekRootKey(root)] ?? null;
        while (at) {
          seen.add(at);
          const shown = shownOf(at);
          const resolution = shown?.resolution;
          // The note, the refusal and "До кроку" change without a new link. The card has to be drawn again.
          const sig = shown && resolution ? JSON.stringify({
            n: peek.slots[at]?.path.length ?? 0,
            link: shown.link,
            dir: shown.dir,
            ok: resolution.ok,
            target: resolution.target,
            cycle: shown.cycle,
            note: resolution.ok ? resolution.note : resolution.message,
            about: resolution.ok ? resolution.about : null,
            open: shown.cycle ? expandedCycles.has(at) : false,
            go: resolution.ok && resolution.go ? resolution.go.key : null,
            steps: resolution.ok ? resolution.steps.map((step) => step.key) : [],
          }) : "";
          let el = peekEls.get(at);
          if (!el || !el.isConnected || el.dataset.sig !== sig) {
            dropPeek(at);
            el = peekCard(at);
            el.dataset.sig = sig;
            peekEls.set(at, el);
          }
          nodes.push(el);
          at = peek.slots[at]?.child ?? null;
        }
      }
      order(box, nodes);
    }
    for (const id of [...peekEls.keys()]) if (!seen.has(id)) dropPeek(id);
    for (const id of [...triggers.keys()]) if (!peek.slots[id]) triggers.delete(id);
    root.querySelectorAll<HTMLElement>("[data-link]").forEach((button) => button.removeAttribute("aria-expanded"));
    for (const slot of Object.values(peek.slots)) {
      const opener = slot.path[0];
      if (!opener) continue;
      const parent = slot.parent === null ? live.get(slot.root.key)?.el : peekEls.get(slot.parent);
      const button = parent?.querySelector<HTMLElement>(`[data-link="${CSS.escape(opener.link)}"][data-dir="${opener.dir}"]`);
      button?.setAttribute("aria-expanded", "true");
    }
    paintMode();
  }
  const applyPeek = (action: PeekAction) => {
    if (action.kind === "mode") {
      peek = { ...peek, mode: action.mode };
      host.savePeek?.(peek);
      paintMode();
      return;
    }
    const context = peekContext();
    if (!context) return;
    peek = reducePeek(peek, action, context);
    host.savePeek?.(peek);
    paintPeeks();
  };

  function render(saved: SequentialState | null) {
    view = input.state === "ready" ? projectReading(input.collection, source, input.provenance)
      : input.state === "error" ? errorView(ref, source, [input.message]) : loadingView(ref, source);
    renderPicker();
    root.dataset.state = view.state;
    if (view.state !== "ready") {
      // Nothing to read now (loading, an error, a tour gone): the place waits for the next ready data, and the host
      // gets it back meanwhile. An error must not erase where the reader was.
      pendingSaved = saved;
      notice.textContent = "";                              // a message about a place is not shown over an error
      live.forEach(dropItem);
      live.clear();
      title.textContent = input.state === "ready" ? input.collection.title : "";
      status.textContent = view.state === "loading" ? "Завантаження…" : view.message;
      status.hidden = false;
      restore = null;
      clearPeeks();
      paintMode();
      return;
    }
    pendingSaved = null;
    status.hidden = true;
    title.textContent = view.title;
    const next = new Map<string, LiveItem>();
    for (const item of view.items) next.set(item.key, itemEl(item, live.get(item.key)));
    live.forEach((l, k) => { if (!next.has(k)) dropItem(l); });
    order(list, [...next.values()].map(l => l.el));          // a kept node stays where it is when it can
    live.clear();
    next.forEach((l, k) => live.set(k, l));
    const a = restoreAnchor(saved, view);
    notice.textContent = a.why ?? "";
    restore = new Restore(a.key, a.offset);
    lastResize = performance.now();
    syncPeek();
    const want = host.peekMode?.();
    const aligned = Boolean(want && want !== peek.mode);
    if (want && aligned) peek = { ...peek, mode: want };
    const context = peekContext();
    if (context) {
      const next = reducePeek(peek, { kind: "reconcile" }, context);
      if (aligned || JSON.stringify(next) !== JSON.stringify(peek)) host.savePeek?.(next);
      peek = next;
    } else if (aligned) host.savePeek?.(peek);
    paintPeeks();
    runRestore();
  }

  const onPick = () => {
    if (view.state === "ready") host.saveState(stateNow());
    else if (pendingSaved) host.saveState(pendingSaved);
    const k = picker.value;
    const to: ReadingSource = k === "all" ? { kind: "all" } : { kind: "tour", tour: k.slice("tour:".length) };
    if (sourceKey(to) === sourceKey(source)) return;
    source = to;
    live.forEach(dropItem);
    live.clear();
    body.scrollTop = 0;
    const kept = parseSequentialState(host.loadState(to));
    render(kept && sourceKey(kept.source) === sourceKey(to) ? kept : null);
  };
  picker.addEventListener("change", onPick);
  const setMode = (mode: "replace" | "append") => {
    if (host.setPeekMode) host.setPeekMode(mode);
    else if (view.state === "ready") applyPeek({ kind: "mode", mode });
    else paintMode();
  };
  const onWorkspaceMode = (event: Event) => {
    const mode = (event as CustomEvent<"replace" | "append">).detail;
    if (mode !== "replace" && mode !== "append") return;
    if (view.state !== "ready") { paintMode(); return; }
    if (peek.mode === mode) { paintMode(); return; }
    applyPeek({ kind: "mode", mode });
  };
  window.addEventListener("workspace-peek-mode", onWorkspaceMode);
  modeReplace.addEventListener("click", () => setMode("replace"));
  modeAppend.addEventListener("click", () => setMode("append"));
  const onPeekClick = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const step = target.closest<HTMLElement>("[data-step-key]");
    if (step?.dataset.stepKey && root.contains(step)) { jumpTo(step.dataset.stepKey); return; }
    const actionBtn = target.closest<HTMLElement>("[data-peek-action]");
    if (actionBtn && root.contains(actionBtn)) {
      const card = actionBtn.closest<HTMLElement>("[data-peek]");
      const id = card?.dataset.peek;
      if (!id || !peek.slots[id]) return;
      const action = actionBtn.dataset.peekAction;
      if (action === "close") {
        const trigger = triggers.get(id) ?? openerFor(id);
        applyPeek({ kind: "close", slot: id });
        focusReturn(id, trigger);
      } else if (action === "reveal") {
        const shown = shownOf(id);
        const cycle = shown?.cycle;
        if (!cycle) return;
        if (!cycle.slot) {
          const slot = peek.slots[id];
          if (slot) jumpTo(slot.root.key);
          const el = slot ? live.get(slot.root.key)?.el : undefined;
          el?.classList.add("sq-mark");
          if (el) window.setTimeout(() => el.classList.remove("sq-mark"), 1200);
          return;
        }
        const el = peekEls.get(cycle.slot);
        if (!el) return;
        reveal(el);
        el.classList.add("sq-mark");
        window.setTimeout(() => el.classList.remove("sq-mark"), 1200);
      } else if (action === "expand") {
        expandedCycles.add(id);
        paintPeeks();
      } else if (action === "back") applyPeek({ kind: "back", slot: id });
      else if (action === "beside") {
        const shown = shownOf(id);
        if (shown?.resolution.ok) {
          if (host.choosePane) host.choosePane(shown.resolution.address, actionBtn);
          else host.open(shown.resolution.address);
        }
      } else if (action === "jump") {
        const shown = shownOf(id);
        const pick = card?.querySelector<HTMLElement>(".sq-peek-pick");
        if (!shown?.resolution.ok) return;
        if (shown.resolution.go) { if (pick) pick.hidden = true; jumpTo(shown.resolution.go.key); return; }
        if (!pick) return;
        pick.hidden = !pick.hidden;
      }
      return;
    }
    const followLink = (link: string, dir: "in" | "out", trigger: HTMLElement) => {
      const card = trigger.closest<HTMLElement>("[data-peek]");
      if (card?.dataset.peek && peek.slots[card.dataset.peek]) {
        const slot = peek.slots[card.dataset.peek];
        if (!slot) return;
        const before = new Set(Object.keys(peek.slots));
        applyPeek({ kind: "open", root: slot.root, from: slot.id, link, dir });
        const added = Object.keys(peek.slots).find((slotId) => !before.has(slotId));
        if (added) { triggers.set(added, trigger); peekEls.get(added)?.focus({ preventScroll: true }); reveal(peekEls.get(added)); }
        else trigger.focus({ preventScroll: true });
        return;
      }
      const item = trigger.closest<HTMLElement>(".sq-item");
      if (!item?.dataset.key) return;
      const at = trigger.closest<HTMLElement>(".sq-target");
      const raw = at?.dataset.rootPosition;
      const position = raw !== undefined && raw !== "" ? Number(raw) : null;
      const before = new Set(Object.keys(peek.slots));
      applyPeek({
        kind: "open",
        root: { key: item.dataset.key, position: Number.isInteger(position) ? position : null },
        from: null,
        link,
        dir,
      });
      const added = Object.keys(peek.slots).find((slotId) => !before.has(slotId));
      if (added) { triggers.set(added, trigger); peekEls.get(added)?.focus({ preventScroll: true }); reveal(peekEls.get(added)); }
      else trigger.focus({ preventScroll: true });
    };
    const chip = target.closest<HTMLElement>("i.bid");
    if (chip && root.contains(chip) && chip.closest(".material-html")) {
      const to = (chip.textContent || "").trim();
      const from = chip.closest<HTMLElement>("[data-block]")?.dataset.block || "";
      const index = host.linkIndex?.() ?? null;
      const ids = index && from ? index.outgoing[from] ?? [] : [];
      const see = ids.map((id) => index?.links[id]).find((item) => item && item.to === to && item.navOnly);
      if (see) followLink(see.id, "out", chip);
      return;
    }
    const linkBtn = target.closest<HTMLElement>("[data-link]");
    if (!linkBtn || !root.contains(linkBtn)) return;
    const link = linkBtn.dataset.link;
    if (!link) return;
    followLink(link, linkBtn.dataset.dir === "in" ? "in" : "out", linkBtn);
  };
  const onPeekKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || disposed) return;
    const pick = root.querySelector<HTMLElement>(".sq-peek-pick:not([hidden])");
    if (pick) { pick.hidden = true; return; }
    const focused = document.activeElement instanceof Element ? document.activeElement.closest<HTMLElement>("[data-peek]") : null;
    const id = focused?.dataset.peek;
    if (!id || !peek.slots[id]) return;
    event.preventDefault();
    const trigger = triggers.get(id) ?? openerFor(id);
    applyPeek({ kind: "close", slot: id });
    focusReturn(id, trigger);
  };
  root.addEventListener("click", onPeekClick);
  root.addEventListener("keydown", onPeekKey);

  render(pendingSaved);

  return {
    update(next: ArticleInput) {
      if (disposed) return;
      // The place before the change: a restoration still under way keeps its own target.
      const before = pendingSaved ?? (view.state === "ready" ? stateNow() : null);
      input = next;
      render(before);
    },
    getState: () => (pendingSaved ?? stateNow()),
    dispose() {
      if (disposed) return;
      disposed = true;
      if (saveTimer) window.clearTimeout(saveTimer);
      resized.disconnect();
      body.removeEventListener("scroll", onScroll);
      body.removeEventListener("wheel", readerMoved);
      body.removeEventListener("touchstart", readerMoved);
      body.removeEventListener("pointerdown", readerMoved);
      body.removeEventListener("keydown", onKey);
      picker.removeEventListener("change", onPick);
      root.removeEventListener("click", onPeekClick);
      root.removeEventListener("keydown", onPeekKey);
      window.removeEventListener("workspace-peek-mode", onWorkspaceMode);
      clearPeeks();
      live.forEach(dropItem);
      live.clear();
      restore = null;
      root.remove();
    },
  };
}
