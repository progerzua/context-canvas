// The Sequential projection of a Collection: what an article shows, in order, for one reading source ("all"
// members, or one tour), and where a reader comes back to after the article was rebuilt. Pure: no DOM.
//
// Every target that can be opened carries a BlockAddress whose expected origin is fixed here, when the address
// is made. A target whose origin cannot be resolved gets no address and says why; its step stays readable.

import type { Collection, CollectionRef, StepAddress, Target } from "./collection.js";
import type { BlockAddress, GroupShape, LineRange, Provenance, ReadingSource, Result, SequentialState } from "./reading.js";
import { sameGroup } from "./reading.js";

// ---------- the projection ----------

/** The origin of each block of the project, as normalizeProvenance gave it. A block missing here is unresolved. */
export type ProvenanceIndex = ReadonlyMap<string, Result<Provenance>>;

/**
 * One target of an item. on: openable, with its address. off-collection: the block was taken off the Collection;
 * the step keeps its lines and says so, nothing is opened. provenance-unresolved: the origin of the block is not
 * known, so no address can promise what will be shown.
 */
export type ReadingTarget =
  | { status: "on"; block: string; range: LineRange | null; position: number; address: BlockAddress }
  | { status: "off-collection" | "provenance-unresolved"; block: string; range: LineRange | null; position: number; message: string };

/**
 * One element of the article. key: a member's gid ("all") or the step's occurrence (a tour); unique in the view.
 * group: for a step of an old tour, the shape of its targets (to be checked before its number is trusted).
 */
export interface ReadingItem {
  key: string;
  n: number;
  kind: "member" | "single" | "group";
  title: string;
  caption: string;
  note: string | null;
  step: StepAddress | null;
  group: GroupShape | null;
  targets: ReadingTarget[];
}

/** The tours a reader can choose for a Collection, in the order the picker shows them. */
export interface SourceChoice { source: ReadingSource; title: string; steps: number }

export type ReadingView =
  | { state: "ready"; ref: CollectionRef; source: ReadingSource; title: string; items: ReadingItem[] }
  | { state: "empty"; ref: CollectionRef; source: ReadingSource; message: string }
  | { state: "route-gone"; ref: CollectionRef; source: ReadingSource; message: string }
  | { state: "error"; ref: CollectionRef; source: ReadingSource; message: string }
  | { state: "loading"; ref: CollectionRef; source: ReadingSource };

export const sourceKey = (s: ReadingSource): string => (s.kind === "all" ? "all" : `tour:${s.tour}`);
const sameSource = (x: ReadingSource, y: ReadingSource) => sourceKey(x) === sourceKey(y);
const sameRef = (x: CollectionRef, y: CollectionRef) => x.project === y.project && x.collection === y.collection;

/** "All blocks", then the Collection's own tours, then the old routes it can read. */
export function sourcesOf(c: Collection): SourceChoice[] {
  return [
    { source: { kind: "all" }, title: "Усі блоки", steps: c.members.length },
    ...c.tours.map(t => ({ source: { kind: "tour" as const, tour: t.id }, title: t.title || t.id, steps: t.steps.length })),
    ...c.routes.map(r => ({ source: { kind: "tour" as const, tour: r.id }, title: r.title || r.id, steps: r.steps.length })),
  ];
}

export const loadingView = (ref: CollectionRef, source: ReadingSource): ReadingView => ({ state: "loading", ref: { ...ref }, source });
export const errorView = (ref: CollectionRef, source: ReadingSource, errors: readonly string[]): ReadingView =>
  ({ state: "error", ref: { ...ref }, source, message: errors.join("; ") || "the collection cannot be read" });

function target(ref: CollectionRef, t: Target, position: number, step: StepAddress | null, grouped: boolean, prov: ProvenanceIndex): ReadingTarget {
  const base = { block: t.block, range: t.range ? { a: t.range.a, b: t.range.b } : null, position };
  if (t.status === "off-collection") {
    return { status: "off-collection", ...base, message: `${t.block} знято з Collection ${ref.collection}; крок і рядки збережено, вміст повернеться, коли блок повернуть` };
  }
  const p = prov.get(t.block);
  if (!p) return { status: "provenance-unresolved", ...base, message: `походження ${t.block} невідоме` };
  if (!p.ok) return { status: "provenance-unresolved", ...base, message: `походження ${t.block} не визначено: ${p.errors.join("; ")}` };
  const address: BlockAddress = {
    project: ref.project, collection: ref.collection, block: t.block, range: base.range,
    ...(step ? { step: { ...step } } : {}), ...(grouped ? { target: position } : {}), expected: { ...p.value },
  };
  return { status: "on", ...base, address };
}

/**
 * The article for one source. "all": every member once, in the reading order, the whole block. A tour: only its
 * steps, repeats kept (the same block twice is two items). An old route's group stays one item with all its
 * targets. A tour that is not (or no longer) readable here is route-gone: never another article instead.
 */
export function projectReading(c: Collection, source: ReadingSource, prov: ProvenanceIndex): ReadingView {
  const ref: CollectionRef = { project: c.project, collection: c.collection };
  if (source.kind === "all") {
    if (!c.members.length) return { state: "empty", ref, source, message: `Collection ${c.collection} не має блоків` };
    const items = c.members.map((m, k): ReadingItem => ({
      key: m.block, n: k + 1, kind: "member", title: m.block, caption: "", note: null, step: null, group: null,
      targets: [target(ref, { block: m.block, range: null, status: "on" }, 0, null, false, prov)],
    }));
    return { state: "ready", ref, source, title: c.title, items };
  }
  const own = c.tours.find(t => t.id === source.tour);
  if (own) {
    const items = own.steps.map((s): ReadingItem => ({
      key: s.address.occurrence, n: s.n, kind: "single", title: s.title, caption: s.caption, note: null,
      step: { ...s.address }, group: null, targets: [target(ref, s.target, 0, s.address, false, prov)],
    }));
    return items.length ? { state: "ready", ref, source, title: own.title || own.id, items }
      : { state: "empty", ref, source, message: `тур ${own.id} не має кроків` };
  }
  const route = c.routes.find(r => r.id === source.tour);
  if (route) {
    const items = route.steps.map((s): ReadingItem => ({
      key: s.address.occurrence, n: s.n, kind: "group", title: s.title, caption: s.caption, note: s.note,
      step: { ...s.address }, group: { targets: s.targets.map(t => ({ block: t.block, range: t.range ? { a: t.range.a, b: t.range.b } : null })) },
      targets: s.targets.map((t, i) => target(ref, t, i, s.address, true, prov)),
    }));
    return items.length ? { state: "ready", ref, source, title: route.title || route.id, items }
      : { state: "empty", ref, source, message: `маршрут ${route.id} не має кроків` };
  }
  const old = source.tour.includes("/");
  return {
    state: "route-gone", ref, source,
    message: old
      ? `маршрут ${source.tour} зараз не читається в ${c.collection}: у Collection немає жодного блока його рев'ю`
      : `туру ${source.tour} немає в Collection ${c.collection}`,
  };
}

// ---------- where to read from after a rebuild ----------

/** The state a view hands its host: the visible item, its offset from the top of the panel, the order around it. */
export function captureState(view: ReadingView, key: string | null, offset: number): SequentialState {
  const items = view.state === "ready" ? view.items : [];
  const item = key === null ? undefined : items.find(i => i.key === key);
  return {
    v: 1, ref: { ...view.ref }, source: view.source,
    key: item ? item.key : null, offset: item && Number.isFinite(offset) ? offset : 0,
    order: items.map(i => i.key),
    group: item?.group ? { targets: item.group.targets.map(t => ({ block: t.block, range: t.range ? { ...t.range } : null })) } : null,
  };
}

/**
 * Where to put the reader. key null: the start of the source. why: what the reader is told when the place could
 * not be kept as it was.
 * - the same item is there (for an old route: with the same group under its number) → it, at the same offset;
 * - an old route's number now holds another group → the start of the route, with a message; never the other group;
 * - the item is gone → the nearest next one of the previous order that is still there, else the nearest previous,
 *   else the start. Numbers of an old route are not identities, so there it goes to the start.
 */
export interface Anchor { key: string | null; offset: number; why: string | null }

export function restoreAnchor(saved: SequentialState | null, view: ReadingView): Anchor {
  const start = (why: string | null): Anchor => ({ key: null, offset: 0, why });
  if (!saved || view.state !== "ready") return start(null);
  if (!sameRef(saved.ref, view.ref) || !sameSource(saved.source, view.source)) return start(null);
  if (saved.key === null) return start(null);
  const byKey = new Map(view.items.map(i => [i.key, i]));
  const here = byKey.get(saved.key);
  const legacy = view.items.some(i => i.kind === "group");
  if (here) {
    if (here.kind === "group") {
      if (!saved.group || !here.group || !sameGroup(saved.group, here.group)) {
        return start(`крок ${saved.key} маршруту тепер інший; читання почато з початку маршруту`);
      }
    }
    return { key: here.key, offset: saved.offset, why: null };
  }
  if (legacy) return start(`кроку ${saved.key} маршруту більше немає; читання почато з початку маршруту`);
  const at = saved.order.indexOf(saved.key);
  if (at >= 0) {
    for (let i = at + 1; i < saved.order.length; i++) {
      const k = saved.order[i]!;
      if (byKey.has(k)) return { key: k, offset: 0, why: `${saved.key} більше немає; показано наступний` };
    }
    for (let i = at - 1; i >= 0; i--) {
      const k = saved.order[i]!;
      if (byKey.has(k)) return { key: k, offset: 0, why: `${saved.key} більше немає; показано попередній` };
    }
  }
  return start(`${saved.key} більше немає; читання почато з початку`);
}
