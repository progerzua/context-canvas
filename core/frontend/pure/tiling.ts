// Pure binary tiling tree for Canvas panes. No DOM, no store, no globals.
// A row puts the first child on the left and the second on the right.
// A column puts the first child on top and the second on the bottom.
// `ratio` is the first child's share of that split. Temporary maximize is runtime-only
// and is omitted from the persisted document. A missing canvas keeps its pane.

export const TILING_VERSION = 1 as const;
export const MIN_RATIO = 0.15;
export const MIN_PANE_PX = 240;
/** Deepest node loadTiling will accept. Root is depth 0. splitPane stops at this depth. */
export const MAX_TREE_DEPTH = 32;

const RATIO_EPS = 1e-9;

export type PaneKind = "spatial" | "sequential" | "block";

export interface ViewBinding {
  projectId: string;
  canvasId: string;
  /** Missing on a document saved before views existed. Those open as Spatial. */
  kind?: PaneKind;
}

export interface LeafNode {
  kind: "leaf";
  paneId: string;
  view: ViewBinding;
  /** Derived at load when a catalog is supplied. Never written to the persisted document. */
  missing?: true;
}

export interface SplitNode {
  kind: "split";
  direction: "row" | "column";
  ratio: number;
  children: readonly [LayoutNode, LayoutNode];
}

export type LayoutNode = LeafNode | SplitNode;

export interface Tiling {
  root: LayoutNode;
  focusedPaneId: string;
  maximizedPaneId: string | null;
}

export type TilingReason =
  | "invalid"
  | "unknown-pane"
  | "duplicate-id"
  | "last-pane"
  | "not-a-split"
  | "invalid-ratio"
  | "invalid-size"
  | "too-deep";

export interface TilingOk {
  ok: true;
  tiling: Tiling;
}

export interface TilingRefusal {
  ok: false;
  reason: TilingReason;
}

export type TilingResult = TilingOk | TilingRefusal;

export interface ResizeOk extends TilingOk {
  minSatisfied: boolean;
}

export type ResizeResult = ResizeOk | TilingRefusal;

export interface ResizeMetrics {
  width: number;
  height: number;
  /** Defaults to MIN_PANE_PX. Every leaf must be at least this size on both axes. */
  minPane?: number;
  /**
   * Pixels reserved by the divider of every split before the ratio is applied.
   * Defaults to 0. Nested proportions are kept; only the addressed split changes.
   */
  gap?: number;
}

export interface PaneFrame {
  paneId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DividerFrame {
  path: readonly number[];
  direction: "row" | "column";
  x: number;
  y: number;
  w: number;
  h: number;
  /** Outer span of this split, including its own divider. */
  span: number;
  /** Offset of that outer box from the measured root, along the split direction. */
  origin: number;
}

export interface LayoutMeasure {
  panes: PaneFrame[];
  dividers: DividerFrame[];
}

export interface LeafInfo {
  paneId: string;
  view: ViewBinding;
  missing: boolean;
}

export interface PersistedView {
  projectId: string;
  canvasId: string;
  /** Omitted for Spatial, so an old document stays byte-for-byte the same. */
  kind?: "sequential" | "block";
}

export interface PersistedLeaf {
  kind: "leaf";
  paneId: string;
  view: PersistedView;
}

export interface PersistedSplit {
  kind: "split";
  direction: "row" | "column";
  ratio: number;
  children: [PersistedNode, PersistedNode];
}

export type PersistedNode = PersistedLeaf | PersistedSplit;

export interface PersistedTiling {
  version: typeof TILING_VERSION;
  root: PersistedNode;
  focusedPaneId: string;
}

export interface CanvasRef {
  projectId: string;
  canvasId: string;
}

function fail(reason: TilingReason): TilingRefusal {
  return { ok: false, reason };
}

function accept(tiling: Tiling): TilingOk {
  return { ok: true, tiling };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNonEmpty(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function sameKeys(v: Record<string, unknown>, keys: readonly string[]): boolean {
  const got = Object.keys(v);
  return got.length === keys.length && keys.every((key) => Object.hasOwn(v, key));
}

function paneKind(value: unknown): PaneKind {
  return value === "sequential" || value === "block" ? value : "spatial";
}

/** A collection change keeps Sequential and Spatial. A Block address belongs to one collection, so that pane becomes Sequential. */
export function collectionChangeKind(from: PaneKind): PaneKind {
  return from === "block" ? "sequential" : from;
}

function viewRecordOk(view: unknown): view is Record<string, unknown> {
  if (!isRecord(view)) return false;
  return Object.keys(view).every((key) => key === "projectId" || key === "canvasId" || key === "kind");
}

function bindingOf(view: unknown): ViewBinding | null {
  if (!isRecord(view) || !isNonEmpty(view.projectId) || !isNonEmpty(view.canvasId)) return null;
  return { projectId: view.projectId, canvasId: view.canvasId, kind: paneKind(view.kind) };
}

function persistView(view: ViewBinding): PersistedView {
  const base = { projectId: view.projectId, canvasId: view.canvasId };
  if (view.kind === "sequential" || view.kind === "block") return { ...base, kind: view.kind };
  return base;
}

function copyNode(node: LayoutNode): LayoutNode {
  if (node.kind === "leaf") {
    const leaf: LeafNode = { kind: "leaf", paneId: node.paneId, view: { ...node.view } };
    if (node.missing === true) leaf.missing = true;
    return leaf;
  }
  return {
    kind: "split",
    direction: node.direction,
    ratio: node.ratio,
    children: [copyNode(node.children[0]), copyNode(node.children[1])],
  };
}

function detached(tiling: Tiling, root: LayoutNode, focusedPaneId: string, maximizedPaneId: string | null): Tiling {
  return { root: copyNode(root), focusedPaneId, maximizedPaneId };
}

function findPath(node: LayoutNode, paneId: string, path: number[] = []): number[] | null {
  if (node.kind === "leaf") return node.paneId === paneId ? path : null;
  return findPath(node.children[0], paneId, [...path, 0]) ?? findPath(node.children[1], paneId, [...path, 1]);
}

function nodeAt(node: LayoutNode, path: readonly number[]): LayoutNode | null {
  let cur = node;
  for (const step of path) {
    if (cur.kind !== "split" || (step !== 0 && step !== 1)) return null;
    cur = cur.children[step];
  }
  return cur;
}

function replaceAt(node: LayoutNode, path: readonly number[], next: LayoutNode): LayoutNode {
  if (path.length === 0) return next;
  if (node.kind !== "split") return next;
  const step = path[0];
  if (step !== 0 && step !== 1) return next;
  const children: [LayoutNode, LayoutNode] = [node.children[0], node.children[1]];
  children[step] = replaceAt(node.children[step], path.slice(1), next);
  return { kind: "split", direction: node.direction, ratio: node.ratio, children };
}

function firstLeaf(node: LayoutNode): LeafNode {
  let cur = node;
  while (cur.kind === "split") cur = cur.children[0];
  return cur;
}

function hasPane(node: LayoutNode, paneId: string): boolean {
  return findPath(node, paneId) !== null;
}

export function leavesOf(tiling: Tiling): LeafInfo[] {
  const out: LeafInfo[] = [];
  const walk = (node: LayoutNode): void => {
    if (node.kind === "leaf") {
      out.push({ paneId: node.paneId, view: { ...node.view }, missing: node.missing === true });
      return;
    }
    walk(node.children[0]);
    walk(node.children[1]);
  };
  walk(tiling.root);
  return out;
}

export function createTiling(paneId: string, view: ViewBinding): TilingResult {
  const binding = bindingOf(view);
  if (!isNonEmpty(paneId) || !binding) return fail("invalid");
  return accept({
    root: { kind: "leaf", paneId, view: binding },
    focusedPaneId: paneId,
    maximizedPaneId: null,
  });
}

export function splitPane(tiling: Tiling, paneId: string, direction: string, newPaneId: string): TilingResult {
  if (direction !== "row" && direction !== "column") return fail("invalid");
  if (!isNonEmpty(newPaneId)) return fail("invalid");
  const path = findPath(tiling.root, paneId);
  if (!path) return fail("unknown-pane");
  if (path.length >= MAX_TREE_DEPTH) return fail("too-deep");
  if (hasPane(tiling.root, newPaneId)) return fail("duplicate-id");
  const leaf = nodeAt(tiling.root, path);
  if (!leaf || leaf.kind !== "leaf") return fail("unknown-pane");
  const born: LeafNode = { kind: "leaf", paneId: newPaneId, view: { ...leaf.view } };
  if (leaf.missing === true) born.missing = true;
  const split: SplitNode = { kind: "split", direction, ratio: 0.5, children: [copyNode(leaf), born] };
  return accept(detached(tiling, replaceAt(tiling.root, path, split), tiling.focusedPaneId, tiling.maximizedPaneId));
}

export function closePane(tiling: Tiling, paneId: string): TilingResult {
  const path = findPath(tiling.root, paneId);
  if (!path) return fail("unknown-pane");
  if (path.length === 0) return fail("last-pane");
  const index = path[path.length - 1];
  if (index !== 0 && index !== 1) return fail("invalid");
  const parent = nodeAt(tiling.root, path.slice(0, -1));
  if (!parent || parent.kind !== "split") return fail("invalid");
  const sibling = parent.children[index === 0 ? 1 : 0];
  const root = replaceAt(tiling.root, path.slice(0, -1), sibling);
  const focusedPaneId = tiling.focusedPaneId === paneId ? firstLeaf(sibling).paneId : tiling.focusedPaneId;
  const maximized = tiling.maximizedPaneId;
  const maximizedPaneId = maximized !== null && hasPane(root, maximized) ? maximized : null;
  return accept(detached(tiling, root, focusedPaneId, maximizedPaneId));
}

export function focusPane(tiling: Tiling, paneId: string): TilingResult {
  if (!hasPane(tiling.root, paneId)) return fail("unknown-pane");
  return accept(detached(tiling, tiling.root, paneId, tiling.maximizedPaneId));
}

/** Change how one pane shows its collection. The project, the collection and every other pane stay. */
export function setPaneKind(tiling: Tiling, paneId: string, kind: string): TilingResult {
  if (kind !== "spatial" && kind !== "sequential" && kind !== "block") return fail("invalid");
  const path = findPath(tiling.root, paneId);
  if (!path) return fail("unknown-pane");
  const leaf = nodeAt(tiling.root, path);
  if (!leaf || leaf.kind !== "leaf") return fail("unknown-pane");
  const view: ViewBinding = { projectId: leaf.view.projectId, canvasId: leaf.view.canvasId, kind };
  const next: LeafNode = { kind: "leaf", paneId, view };
  return accept(detached(tiling, replaceAt(tiling.root, path, next), tiling.focusedPaneId, tiling.maximizedPaneId));
}

/** Point one existing pane at another canvas. The paneId stays; only that leaf is replaced. */
export function setPaneView(tiling: Tiling, paneId: string, view: ViewBinding): TilingResult {
  const binding = bindingOf(view);
  if (!binding) return fail("invalid");
  const path = findPath(tiling.root, paneId);
  if (!path) return fail("unknown-pane");
  const leaf = nodeAt(tiling.root, path);
  if (!leaf || leaf.kind !== "leaf") return fail("unknown-pane");
  // An omitted kind keeps the pane's view. Only an explicit kind changes it, so a new
  // collection does not silently become Spatial.
  let kind: PaneKind = paneKind(leaf.view.kind);
  if (view.kind === "spatial" || view.kind === "sequential" || view.kind === "block") kind = view.kind;
  const nextView: ViewBinding = { projectId: binding.projectId, canvasId: binding.canvasId, kind };
  const next: LeafNode = { kind: "leaf", paneId, view: nextView };
  return accept(detached(tiling, replaceAt(tiling.root, path, next), tiling.focusedPaneId, tiling.maximizedPaneId));
}

export function maximizePane(tiling: Tiling, paneId: string): TilingResult {
  if (!hasPane(tiling.root, paneId)) return fail("unknown-pane");
  return accept(detached(tiling, tiling.root, tiling.focusedPaneId, paneId));
}

export function clearMaximized(tiling: Tiling): TilingResult {
  return accept(detached(tiling, tiling.root, tiling.focusedPaneId, null));
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Need {
  w: number;
  h: number;
}

export interface SplitShares {
  content: number;
  first: number;
  second: number;
}

/**
 * The only split formula. `gap` is the divider between the children; `ratio` is the first
 * child's share of the space that remains. boxAt and measureNode both call this.
 */
export function splitSpan(span: number, ratio: number, gap: number): SplitShares {
  const content = span - gap;
  const first = content * ratio;
  return { content, first, second: content - first };
}

/** Inverse of splitSpan. `offset` is the pointer position from the split's origin. */
export function ratioAt(offset: number, span: number, gap: number): number {
  const content = span - gap;
  if (!(content > 0)) return MIN_RATIO;
  return (offset - gap / 2) / content;
}

function needOf(node: LayoutNode, minPane: number, gap: number): Need {
  if (node.kind === "leaf") return { w: minPane, h: minPane };
  const first = needOf(node.children[0], minPane, gap);
  const second = needOf(node.children[1], minPane, gap);
  if (node.direction === "row") return { w: first.w + second.w + gap, h: Math.max(first.h, second.h) };
  return { w: Math.max(first.w, second.w), h: first.h + second.h + gap };
}

interface AxisSplit {
  first: number;
  second: number;
  span: number;
}

/**
 * The stored ratio is kept when both children already clear their minimum.
 * A shortfall raises that child's share. A span that cannot hold the sum lays the
 * children out at their minima and the extra becomes overflow.
 */
function axisSplit(span: number, ratio: number, gap: number, firstNeed: number, secondNeed: number): AxisSplit {
  const minSpan = firstNeed + secondNeed + gap;
  if (!(span >= minSpan - 1e-6)) return { first: firstNeed, second: secondNeed, span: minSpan };
  const shares = splitSpan(span, ratio, gap);
  if (shares.first < firstNeed - 1e-9) return { first: firstNeed, second: span - gap - firstNeed, span };
  if (shares.second < secondNeed - 1e-9) return { first: span - gap - secondNeed, second: secondNeed, span };
  return { first: shares.first, second: shares.second, span };
}

interface Laid {
  panes: PaneFrame[];
  dividers: DividerFrame[];
  boxes: Map<string, Box>;
}

function layoutTree(node: LayoutNode, width: number, height: number, gap: number, minPane: number): Laid {
  const panes: PaneFrame[] = [];
  const dividers: DividerFrame[] = [];
  const boxes = new Map<string, Box>();
  const walk = (current: LayoutNode, x: number, y: number, w: number, h: number, path: number[]): Box => {
    if (current.kind === "leaf") {
      const box = { x, y, w: Math.max(w, minPane), h: Math.max(h, minPane) };
      panes.push({ paneId: current.paneId, x: box.x, y: box.y, w: box.w, h: box.h });
      boxes.set(path.join("."), box);
      return box;
    }
    const firstNeed = needOf(current.children[0], minPane, gap);
    const secondNeed = needOf(current.children[1], minPane, gap);
    let box: Box;
    if (current.direction === "row") {
      const alloc = axisSplit(w, current.ratio, gap, firstNeed.w, secondNeed.w);
      const cross = Math.max(h, firstNeed.h, secondNeed.h);
      const left = walk(current.children[0], x, y, alloc.first, cross, [...path, 0]);
      const right = walk(current.children[1], x + alloc.first + gap, y, alloc.second, cross, [...path, 1]);
      box = { x, y, w: Math.max(alloc.span, right.x + right.w - x), h: Math.max(cross, left.h, right.h) };
      dividers.push({ path, direction: "row", x: x + alloc.first, y, w: gap, h: box.h, span: box.w, origin: x });
    } else {
      const alloc = axisSplit(h, current.ratio, gap, firstNeed.h, secondNeed.h);
      const cross = Math.max(w, firstNeed.w, secondNeed.w);
      const top = walk(current.children[0], x, y, cross, alloc.first, [...path, 0]);
      const bottom = walk(current.children[1], x, y + alloc.first + gap, cross, alloc.second, [...path, 1]);
      box = { x, y, w: Math.max(cross, top.w, bottom.w), h: Math.max(alloc.span, bottom.y + bottom.h - y) };
      dividers.push({ path, direction: "column", x, y: y + alloc.first, w: box.w, h: gap, span: box.h, origin: y });
    }
    boxes.set(path.join("."), box);
    return box;
  };
  walk(node, 0, 0, width, height, []);
  return { panes, dividers, boxes };
}

function boxAt(root: LayoutNode, path: readonly number[], width: number, height: number, gap: number, minPane: number): Box | null {
  return layoutTree(root, width, height, gap, minPane).boxes.get(path.join(".")) ?? null;
}

function measureNode(node: LayoutNode, width: number, height: number, gap: number, minPane: number): LayoutMeasure {
  const laid = layoutTree(node, width, height, gap, minPane);
  return { panes: laid.panes, dividers: laid.dividers };
}

export function measurePanes(tiling: Tiling, width: number, height: number, gap = 0, minPane = MIN_PANE_PX): PaneFrame[] {
  return measureNode(tiling.root, width, height, gap, minPane).panes;
}

export function measureLayout(tiling: Tiling, width: number, height: number, gap = 0, minPane = MIN_PANE_PX): LayoutMeasure {
  return measureNode(tiling.root, width, height, gap, minPane);
}

export function resizeSplit(tiling: Tiling, path: readonly number[], ratio: number, metrics?: ResizeMetrics): ResizeResult {
  const node = nodeAt(tiling.root, path);
  if (!node || node.kind !== "split") return fail("not-a-split");
  if (!Number.isFinite(ratio)) return fail("invalid-ratio");

  let lo = MIN_RATIO;
  let hi = 1 - MIN_RATIO;
  let minSatisfied = true;
  let gap = 0;
  let minPane = MIN_PANE_PX;
  if (metrics) {
    minPane = metrics.minPane ?? MIN_PANE_PX;
    gap = metrics.gap ?? 0;
    if (!Number.isFinite(metrics.width) || !Number.isFinite(metrics.height) || metrics.width <= 0 || metrics.height <= 0) {
      return fail("invalid-size");
    }
    if (!Number.isFinite(minPane) || minPane < 0 || !Number.isFinite(gap) || gap < 0) return fail("invalid-size");
    const box = boxAt(tiling.root, path, metrics.width, metrics.height, gap, minPane);
    if (!box) return fail("not-a-split");
    const span = node.direction === "row" ? box.w : box.h;
    const content = splitSpan(span, node.ratio, gap).content;
    const firstNeed = needOf(node.children[0], minPane, gap);
    const secondNeed = needOf(node.children[1], minPane, gap);
    const firstAxis = node.direction === "row" ? firstNeed.w : firstNeed.h;
    const secondAxis = node.direction === "row" ? secondNeed.w : secondNeed.h;
    if (minPane > 0 && content > 0) {
      const pixelLo = firstAxis / content;
      const pixelHi = 1 - secondAxis / content;
      const nextLo = Math.max(MIN_RATIO, pixelLo);
      const nextHi = Math.min(1 - MIN_RATIO, pixelHi);
      if (nextLo <= nextHi + 1e-9) {
        lo = nextLo;
        hi = nextHi;
      } else minSatisfied = false;
    } else if (!(content > 0)) minSatisfied = false;
  }

  const next: SplitNode = {
    kind: "split",
    direction: node.direction,
    ratio: Math.min(hi, Math.max(lo, ratio)),
    children: [node.children[0], node.children[1]],
  };
  const root = replaceAt(tiling.root, path, next);
  if (metrics && minPane > 0) {
    const need = needOf(root, minPane, gap);
    if (metrics.width + 1e-6 < need.w || metrics.height + 1e-6 < need.h) minSatisfied = false;
  }
  return {
    ok: true,
    minSatisfied,
    tiling: detached(tiling, root, tiling.focusedPaneId, tiling.maximizedPaneId),
  };
}

function persistNode(node: LayoutNode): PersistedNode {
  if (node.kind === "leaf") {
    return { kind: "leaf", paneId: node.paneId, view: persistView(node.view) };
  }
  return {
    kind: "split",
    direction: node.direction,
    ratio: node.ratio,
    children: [persistNode(node.children[0]), persistNode(node.children[1])],
  };
}

export function saveTiling(tiling: Tiling): PersistedTiling {
  return { version: TILING_VERSION, root: persistNode(tiling.root), focusedPaneId: tiling.focusedPaneId };
}

function parseNode(value: unknown, seen: Set<object>, depth: number): LayoutNode | null {
  if (depth > MAX_TREE_DEPTH) return null;
  if (!isRecord(value) || seen.has(value)) return null;
  seen.add(value);
  if (value.kind === "leaf") {
    if (!sameKeys(value, ["kind", "paneId", "view"]) || !isNonEmpty(value.paneId)) return null;
    if (!viewRecordOk(value.view)) return null;
    const view = bindingOf(value.view);
    if (!view) return null;
    return { kind: "leaf", paneId: value.paneId, view };
  }
  if (value.kind !== "split") return null;
  if (!sameKeys(value, ["kind", "direction", "ratio", "children"])) return null;
  if (value.direction !== "row" && value.direction !== "column") return null;
  if (typeof value.ratio !== "number" || !Number.isFinite(value.ratio)) return null;
  if (value.ratio < MIN_RATIO - RATIO_EPS || value.ratio > 1 - MIN_RATIO + RATIO_EPS) return null;
  if (!Array.isArray(value.children) || value.children.length !== 2) return null;
  const rawFirst = value.children[0];
  const rawSecond = value.children[1];
  if (rawFirst === undefined || rawSecond === undefined) return null;
  const first = parseNode(rawFirst, seen, depth + 1);
  const second = parseNode(rawSecond, seen, depth + 1);
  if (!first || !second) return null;
  return { kind: "split", direction: value.direction, ratio: value.ratio, children: [first, second] };
}

function uniqueIds(node: LayoutNode, ids: Set<string>): boolean {
  if (node.kind === "leaf") {
    if (ids.has(node.paneId)) return false;
    ids.add(node.paneId);
    return true;
  }
  return uniqueIds(node.children[0], ids) && uniqueIds(node.children[1], ids);
}

function markMissing(node: LayoutNode, catalog: readonly CanvasRef[]): LayoutNode {
  if (node.kind === "leaf") {
    const known = catalog.some((entry) => entry.projectId === node.view.projectId && entry.canvasId === node.view.canvasId);
    if (known) return node;
    return { kind: "leaf", paneId: node.paneId, view: { ...node.view }, missing: true };
  }
  return {
    kind: "split",
    direction: node.direction,
    ratio: node.ratio,
    children: [markMissing(node.children[0], catalog), markMissing(node.children[1], catalog)],
  };
}

export function loadTiling(data: unknown, catalog?: readonly CanvasRef[]): TilingResult {
  if (!isRecord(data) || !sameKeys(data, ["version", "root", "focusedPaneId"])) return fail("invalid");
  if (data.version !== TILING_VERSION || !isNonEmpty(data.focusedPaneId)) return fail("invalid");
  const root = parseNode(data.root, new Set(), 0);
  if (!root) return fail("invalid");
  const ids = new Set<string>();
  if (!uniqueIds(root, ids) || !ids.has(data.focusedPaneId)) return fail("invalid");
  if (catalog === undefined) {
    return accept({ root, focusedPaneId: data.focusedPaneId, maximizedPaneId: null });
  }
  if (!Array.isArray(catalog)) return fail("invalid");
  const refs: CanvasRef[] = [];
  for (const entry of catalog) {
    const binding = bindingOf(entry);
    if (!binding) return fail("invalid");
    refs.push(binding);
  }
  return accept({ root: markMissing(root, refs), focusedPaneId: data.focusedPaneId, maximizedPaneId: null });
}
