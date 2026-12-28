// MountMaterial for the compact article and the full-pane Block View.
// Types come from pure/material.ts and core/state/dist/reading.js. This file does not
// declare an address or a provenance of its own, and it does not compare revisions:
// the host has already passed ready material or a status.
// The container is whatever object can create and replace elements. A browser passes
// an Element; the Node test passes a stand-in with the same methods. No document ids,
// no listener on window or document, so two mounts do not share a subscription.
// MaterialHtml is the fragment Canvas already shows inline. It stays in the page so
// the theme and styles apply. Active agent HTML is already a server iframe inside
// that fragment (class imported-block, capability URL); it is not wrapped again.
// The host handles chip and list navigation.
import type { LinkItem, LinkLists } from "../../state/dist/links.js";
import { linkId } from "../../state/dist/links.js";
import { rangeLabel, readReference } from "../../state/dist/address.js";
import type { BlockAddress, LineRange } from "../../state/dist/reading.js";
import type { MaterialMode, MaterialNavigate, MaterialPayload, MountMaterial } from "./material.js";

/** Reserved rows. A late update replaces this box; the box itself does not depend on the address. */
const LOADING_ROWS = 8;
const LOADING_MIN_HEIGHT = "11.2em";
/** Lines kept around a compact range so the step can be read without the whole block. */
const COMPACT_CONTEXT = 3;

interface CopyEvent {
  preventDefault(): void;
  clipboardData?: { setData(type: string, data: string): void } | null;
}

interface MaterialHost {
  className: string;
  textContent: string | null;
  innerHTML: string;
  setAttribute(name: string, value: string): void;
  append(child: MaterialHost): void;
  replaceChildren(...children: MaterialHost[]): void;
  addEventListener(type: string, listener: (event: CopyEvent) => void): void;
  removeEventListener(type: string, listener: (event: CopyEvent) => void): void;
  scrollIntoView?(options: { block: "nearest" }): void;
  ownerDocument: { createElement(tag: string): MaterialHost };
}

interface Session {
  address: BlockAddress;
  payload: MaterialPayload;
  mode: MaterialMode;
  onNavigate: MaterialNavigate;
  lists: LinkLists | null;
}

const END_STATUS: Record<LinkItem["status"], string> = {
  "in-article": "у статті",
  "in-collection": "у колекції",
  "off-collection": "поза колекцією",
  "missing": "немає блока",
};

function rangeText(lines: LineRange | null): string {
  return lines ? rangeLabel(lines) : "";
}

function linkButton(doc: MaterialHost["ownerDocument"], item: LinkItem): MaterialHost {
  const button = create(doc, "button");
  button.className = "material-link";
  button.setAttribute("type", "button");
  button.setAttribute("data-link", item.link.id);
  button.setAttribute("data-dir", item.dir);
  labelLink(button, item);
  return button;
}

function labelLink(button: MaterialHost, item: LinkItem): void {
  button.setAttribute("data-status", item.status);
  const name = item.link.labels.find((label) => label.length > 0) ?? item.other;
  const lines = rangeText(item.lines);
  button.textContent = [name, lines, END_STATUS[item.status]].filter((part) => part.length > 0).join(" · ");
}

function linkColumn(doc: MaterialHost["ownerDocument"], title: string, items: readonly LinkItem[]): MaterialHost {
  const col = create(doc, "div");
  col.className = "material-link-col";
  const heading = create(doc, "div");
  heading.className = "material-link-heading";
  heading.textContent = title;
  col.append(heading);
  for (const item of items) col.append(linkButton(doc, item));
  return col;
}

function linkLists(doc: MaterialHost["ownerDocument"], lists: LinkLists): MaterialHost {
  const details = create(doc, "details");
  details.className = "material-links";
  const summary = create(doc, "summary");
  summary.textContent = `Вхідні ${lists.incoming.length} · Вихідні ${lists.outgoing.length}`;
  const cols = create(doc, "div");
  cols.className = "material-link-cols";
  cols.append(linkColumn(doc, "Вхідні", lists.incoming));
  cols.append(linkColumn(doc, "Вихідні", lists.outgoing));
  details.append(summary);
  details.append(cols);
  return details;
}

function isHost(value: object): value is MaterialHost {
  if (!("ownerDocument" in value) || !("replaceChildren" in value) || !("addEventListener" in value) || !("removeEventListener" in value)) return false;
  const doc = (value as { ownerDocument?: unknown }).ownerDocument;
  return doc !== null && typeof doc === "object" && "createElement" in doc;
}

const create = (doc: MaterialHost["ownerDocument"], tag: string): MaterialHost => doc.createElement(tag);

interface TextLink extends MaterialHost {
  getAttribute(name: string): string | null;
  click?(): void;
}

/** "C1:20-22", "C1:20" and "ns/C1" from a chip, read by the one address grammar. Lines start at 1, a ≤ b. */
function refOf(raw: string): { to: string; range: LineRange | null } | null {
  const w = readReference(raw);
  if (!w) return null;
  if (w.a === undefined || w.b === undefined) return { to: w.block, range: null };
  if (!Number.isInteger(w.a) || !Number.isInteger(w.b) || w.a < 1 || w.b < w.a) return null;
  return { to: w.block, range: { a: w.a, b: w.b } };
}

/** Inline refs and see chips follow the same edge as a list row, and Tab / Enter can reach them. */
function armTextLinks(slot: MaterialHost, from: string): void {
  const finder = (slot as TextLink & { querySelectorAll?(selector: string): ArrayLike<TextLink> }).querySelectorAll;
  if (typeof finder !== "function") return;
  for (const el of Array.from(finder.call(slot, "span.ref[data-ref], i.bid"))) {
    const ref = el.getAttribute("data-ref");
    const parsed = ref ? refOf(ref) : refOf(el.textContent || "");
    if (!parsed) continue;
    const id = linkId(from, parsed.to, parsed.range);
    el.setAttribute("data-link", id);
    el.setAttribute("data-dir", "out");
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
  }
  const keyed = slot as unknown as {
    addEventListener: (type: string, listener: (event: { key?: string; preventDefault: () => void; target?: TextLink }) => void) => void;
  };
  keyed.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const target = event.target;
    if (!target || target.getAttribute("role") !== "button" || !target.getAttribute("data-link")) return;
    event.preventDefault();
    target.click?.();
  });
}

function lineCopy(payload: MaterialPayload): string | null {
  if (payload.status !== "ready" || payload.kind !== "lines") return null;
  return payload.segments.flatMap((seg) => seg.lines.map((line) => line.text)).join("\n");
}

function revisionLabel(revision: string): string {
  return /^[0-9a-f]{40}$/i.test(revision) ? revision.slice(0, 7) : revision;
}

function gapLabel(from: number, to: number): string {
  return from === to ? `⋯ рядок ${from} пропущено` : `⋯ рядки ${from}–${to} пропущено`;
}

function originOf(doc: MaterialHost["ownerDocument"], payload: MaterialPayload): MaterialHost {
  const row = create(doc, "div");
  row.className = "material-origin";
  if (payload.status === "ready" && payload.kind === "lines") {
    const path = create(doc, "span");
    path.className = "material-path";
    path.textContent = payload.path;
    const revision = create(doc, "span");
    revision.className = "material-revision";
    if (payload.revision === null) {
      revision.textContent = "немає ревізії";
      revision.setAttribute("data-revision", "");
    } else {
      revision.textContent = revisionLabel(payload.revision);
      revision.setAttribute("data-revision", payload.revision);
      revision.setAttribute("title", payload.revision);
    }
    row.append(path);
    row.append(revision);
  } else if (payload.status === "ready" && payload.kind === "html" && payload.title !== null) {
    const title = create(doc, "div");
    title.className = "material-title";
    title.textContent = payload.title;
    row.append(title);
  }
  return row;
}

interface ShownLine {
  n: number;
  text: string;
}

function shownLines(payload: MaterialPayload, mode: MaterialMode, expanded: boolean): { all: ShownLine[]; shown: ShownLine[] } | null {
  if (payload.status !== "ready" || payload.kind !== "lines") return null;
  const all = payload.segments.flatMap((seg) => seg.lines.map((line) => ({ n: line.n, text: line.text })));
  const range = payload.range;
  if (mode !== "compact" || expanded || range === null) return { all, shown: all };
  const from = range.a - COMPACT_CONTEXT;
  const to = range.b + COMPACT_CONTEXT;
  return { all, shown: all.filter((line) => line.n >= from && line.n <= to) };
}

function bodyOf(doc: MaterialHost["ownerDocument"], payload: MaterialPayload, mode: MaterialMode, expanded: boolean): { body: MaterialHost; anchor: MaterialHost | null; hidden: boolean } {
  const body = create(doc, "div");
  body.className = "material-body";
  if (payload.status === "loading") {
    const box = create(doc, "div");
    box.className = "material-loading";
    box.setAttribute("data-rows", String(LOADING_ROWS));
    box.setAttribute("style", `min-height:${LOADING_MIN_HEIGHT}`);
    box.textContent = "";
    body.append(box);
    return { body, anchor: null, hidden: false };
  }
  if (payload.status === "unavailable") {
    const status = create(doc, "div");
    status.className = "material-status";
    status.setAttribute("data-reason", payload.reason);
    status.textContent = payload.message;
    body.append(status);
    return { body, anchor: null, hidden: false };
  }
  if (payload.kind === "html") {
    const slot = create(doc, "div");
    slot.className = "material-html";
    slot.innerHTML = payload.html;
    body.append(slot);
    return { body, anchor: null, hidden: false };
  }
  const lines = shownLines(payload, mode, expanded);
  if (!lines) return { body, anchor: null, hidden: false };
  body.className = "material-body material-lines";
  const range = payload.range;
  const marked = (n: number) => range !== null && n >= range.a && n <= range.b;
  let anchor: MaterialHost | null = null;
  const appendGap = (from: number, to: number) => {
    const gap = create(doc, "div");
    gap.className = "material-gap";
    gap.textContent = gapLabel(from, to);
    body.append(gap);
  };
  const appendLine = (line: ShownLine) => {
    const on = marked(line.n);
    const row = create(doc, "div");
    row.className = on ? "material-line is-on" : "material-line";
    row.setAttribute("data-line", String(line.n));
    if (on) row.setAttribute("data-on", "1");
    const no = create(doc, "span");
    no.className = "material-no";
    no.setAttribute("data-n", String(line.n));
    no.textContent = String(line.n);
    const code = create(doc, "span");
    code.className = "material-code";
    code.textContent = line.text;
    row.append(no);
    row.append(code);
    body.append(row);
    if (on && anchor === null) anchor = row;
  };
  const { all, shown } = lines;
  const firstAll = all[0];
  const lastAll = all[all.length - 1];
  const firstShown = shown[0];
  const lastShown = shown[shown.length - 1];
  if (firstAll && firstShown && firstShown.n > firstAll.n) appendGap(firstAll.n, firstShown.n - 1);
  let prev: number | null = null;
  for (const line of shown) {
    if (prev !== null && line.n > prev + 1) appendGap(prev + 1, line.n - 1);
    appendLine(line);
    prev = line.n;
  }
  if (lastAll && lastShown && lastShown.n < lastAll.n) appendGap(lastShown.n + 1, lastAll.n);
  return { body, anchor, hidden: shown.length < all.length };
}

function asEl(node: unknown): MaterialHost | null {
  if (!node || typeof node !== "object") return null;
  if ("setAttribute" in node && typeof (node as MaterialHost).setAttribute === "function") return node as MaterialHost;
  const parent = (node as { parentElement?: unknown }).parentElement;
  return asEl(parent);
}

function inside(root: MaterialHost, node: MaterialHost | null): boolean {
  let cur: MaterialHost | null = node;
  while (cur) {
    if (cur === root) return true;
    const up = (cur as MaterialHost & { parentElement?: MaterialHost; parent?: MaterialHost }).parentElement
      ?? (cur as { parent?: MaterialHost }).parent
      ?? null;
    cur = up;
  }
  return false;
}

function childList(el: MaterialHost): MaterialHost[] {
  const raw = (el as MaterialHost & { children?: ArrayLike<MaterialHost> }).children;
  return raw ? Array.from(raw) : [];
}

function descendants(root: MaterialHost): MaterialHost[] {
  const out: MaterialHost[] = [];
  const visit = (el: MaterialHost): void => {
    out.push(el);
    for (const child of childList(el)) visit(child);
  };
  visit(root);
  return out;
}

interface SelRange { startContainer: unknown; startOffset: number; endContainer: unknown; endOffset: number }

/** The selected code text, without line numbers or controls. Null when the copy should be left alone. */
function selectedCode(host: MaterialHost, doc: MaterialHost["ownerDocument"]): string | null {
  const getSel = (doc as { getSelection?: () => { isCollapsed?: boolean; rangeCount?: number; getRangeAt?: (i: number) => SelRange } | null }).getSelection;
  if (typeof getSel !== "function") return null;
  const sel = getSel.call(doc);
  if (!sel || sel.isCollapsed || sel.rangeCount === 0 || typeof sel.getRangeAt !== "function") return null;
  const range = sel.getRangeAt(0);
  const start = asEl(range.startContainer);
  const end = asEl(range.endContainer);
  if (!inside(host, start) || !inside(host, end)) return null;
  const all = descendants(host);
  const startAt = start ? all.indexOf(start) : -1;
  const endAt = end ? all.indexOf(end) : -1;
  if (startAt < 0 || endAt < 0) return null;
  const from = Math.min(startAt, endAt);
  const to = Math.max(startAt, endAt);
  const parts: string[] = [];
  for (let i = from; i <= to; i++) {
    const el = all[i];
    if (!el || !el.className.split(/\s+/).includes("material-code")) continue;
    const raw = el.textContent ?? "";
    const text = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (el === start && el === end) {
      const a = Math.min(range.startOffset, range.endOffset);
      const b = Math.max(range.startOffset, range.endOffset);
      if (a === b) return null;
      parts.push(text.slice(a, b));
    } else if (el === start) {
      if (text.length > 0 && range.startOffset >= text.length) continue;
      parts.push(text.slice(range.startOffset));
    } else if (el === end) {
      if (text.length > 0 && range.endOffset === 0) continue;
      parts.push(text.slice(0, range.endOffset));
    } else {
      parts.push(text);
    }
  }
  return parts.length ? parts.join("\n") : null;
}

export const mountMaterial: MountMaterial = (container, address, payload, mode, onNavigate, lists = null) => {
  if (!isHost(container)) throw new Error("material: container cannot mount");
  const host = container;
  const doc = host.ownerDocument;
  let disposed = false;
  let expanded = false;
  let current: Session = { address, payload, mode, onNavigate, lists };
  let onCopy: ((event: CopyEvent) => void) | null = null;
  let expandEl: MaterialHost | null = null;
  let onExpand: ((event: CopyEvent) => void) | null = null;

  const clearExpand = (): void => {
    if (expandEl !== null && onExpand !== null) expandEl.removeEventListener("click", onExpand);
    expandEl = null;
    onExpand = null;
  };

  const syncCopy = (): void => {
    const want = lineCopy(current.payload) !== null;
    if (want && onCopy === null) {
      onCopy = (event) => {
        if (disposed) return;
        // No selection, or a selection outside the code: leave the browser's copy alone.
        const text = selectedCode(host, doc);
        if (text === null) return;
        event.preventDefault();
        event.clipboardData?.setData("text/plain", text);
      };
      host.addEventListener("copy", onCopy);
    } else if (!want && onCopy !== null) {
      host.removeEventListener("copy", onCopy);
      onCopy = null;
    }
  };

  let rows: MaterialHost[] = [];
  const paint = (): void => {
    clearExpand();
    const root = create(doc, "div");
    root.className = "material-view";
    root.setAttribute("data-mode", current.mode);
    root.setAttribute("data-status", current.payload.status);
    root.append(originOf(doc, current.payload));
    const built = bodyOf(doc, current.payload, current.mode, expanded);
    root.append(built.body);
    const htmlSlot = (root as { querySelector?(selector: string): MaterialHost | null }).querySelector?.(".material-html") ?? null;
    if (htmlSlot && current.payload.status === "ready" && current.payload.kind === "html") armTextLinks(htmlSlot, current.address.block);
    // Compact mode draws no "open beside" control. The article has that button and calls onNavigate itself.
    // A folded range offers the rest of this block, not another pane.
    if (current.mode === "compact" && built.hidden) {
      const button = create(doc, "button");
      button.className = "material-expand";
      button.setAttribute("type", "button");
      button.setAttribute("data-action", "expand");
      button.textContent = "показати весь блок";
      onExpand = () => {
        if (disposed) return;
        expanded = true;
        paint();
      };
      button.addEventListener("click", onExpand);
      expandEl = button;
      root.append(button);
    }
    rows = [];
    if (current.lists && current.payload.status !== "loading") {
      const details = linkLists(doc, current.lists);
      rows = descendants(details).filter(el => el.className === "material-link");
      root.append(details);
    }
    host.replaceChildren(root);
    if (current.mode === "full" && built.anchor) built.anchor.scrollIntoView?.({ block: "nearest" });
    syncCopy();
  };

  paint();

  return {
    update(nextAddress, nextPayload, nextMode, nextNavigate, lists) {
      if (disposed) return;
      // A membership-only update must not reset code scroll, iframe state, or an open list.
      if (nextMode === "full" && current.mode === nextMode && current.address === nextAddress
          && current.payload === nextPayload && current.lists && lists) {
        const before = [...current.lists.incoming, ...current.lists.outgoing];
        const after = [...lists.incoming, ...lists.outgoing];
        if (rows.length === after.length && before.length === after.length &&
            after.every((item, i) => item.link.id === before[i]?.link.id && item.dir === before[i]?.dir)) {
          rows.forEach((row, i) => labelLink(row, after[i]!));
          current = { ...current, lists, onNavigate: nextNavigate };
          return;
        }
      }
      const sameRange = current.address.block === nextAddress.block
        && current.address.range?.a === nextAddress.range?.a
        && current.address.range?.b === nextAddress.range?.b
        && current.mode === nextMode;
      if (!sameRange || nextMode !== "compact") expanded = false;
      current = {
        address: nextAddress,
        payload: nextPayload,
        mode: nextMode,
        onNavigate: nextNavigate,
        lists: lists !== undefined ? lists : current.lists,
      };
      paint();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearExpand();
      if (onCopy !== null) {
        host.removeEventListener("copy", onCopy);
        onCopy = null;
      }
      host.replaceChildren();
    },
  };
};
