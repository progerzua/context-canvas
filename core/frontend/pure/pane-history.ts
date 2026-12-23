// The Back stack of one pane. The tiling document keeps only the current kind;
// this record keeps where Назад returns, and the opaque Sequential or Block payload.
// A damaged record opens empty. It never throws.

export const PANE_BACK_LIMIT = 20;

/** Where one pane's reading and Back stack are stored: pane, project and collection. */
export function readingStorageKey(project: string, collection: string, paneId: string): string {
  return `workspace-reading:${project}:${collection}:${paneId}`;
}

/** The key written before a collection was part of it. */
export function legacyReadingKey(project: string, paneId: string): string {
  return `workspace-reading:${project}:${paneId}`;
}

/** The collection whose Back stack receives an entry. A collection change stores it on the one the pane lands on. */
export function backRecordCollection(current: string, next: string | null | undefined): string {
  return next && next !== current ? next : current;
}

/** When Back restores a Block whose address names another collection, that collection is where the pane returns. */
export function blockReturnCollection(place: PanePlace, current: string): string | null {
  if (place.kind !== "block" || !place.address || typeof place.address !== "object") return null;
  const collection = (place.address as { collection?: unknown }).collection;
  if (typeof collection !== "string" || collection.length === 0 || collection === current) return null;
  return collection;
}

/**
 * Read the record for this collection. A legacy record without a collection is copied into this
 * collection once and then removed, so it is not applied again to a second collection.
 */
export function takeReadingRecord(
  load: (key: string) => unknown,
  save: (key: string, value: unknown) => void,
  drop: (key: string) => void,
  project: string,
  collection: string,
  paneId: string,
): { key: string; raw: unknown } {
  const key = readingStorageKey(project, collection, paneId);
  const current = load(key);
  if (current != null) return { key, raw: current };
  const legacy = legacyReadingKey(project, paneId);
  const old = load(legacy);
  if (old != null) {
    save(key, old);
    drop(legacy);
    return { key, raw: old };
  }
  return { key, raw: null };
}

export type PanePlace =
  | { kind: "spatial" }
  | { kind: "sequential"; state: unknown }
  | { kind: "block"; address: unknown; scroll?: number };

export interface PaneReading {
  back: PanePlace[];
  sequential: unknown;
  block: unknown;
  /** Opaque Sequential states keyed by sourceKey. The host does not read them. */
  sources: Record<string, unknown> | null;
}

export function emptyReading(): PaneReading {
  return { back: [], sequential: null, block: null, sources: null };
}

function placeOf(value: unknown): PanePlace | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === "spatial") return { kind: "spatial" };
  if (kind === "sequential") return { kind: "sequential", state: (value as { state?: unknown }).state ?? null };
  if (kind === "block") {
    const address = (value as { address?: unknown }).address ?? null;
    const scroll = (value as { scroll?: unknown }).scroll;
    if (typeof scroll === "number" && Number.isFinite(scroll)) return { kind: "block", address, scroll };
    return { kind: "block", address };
  }
  return null;
}

/** Drop entries that are not a place. Anything else still opens. */
export function loadReading(raw: unknown): PaneReading {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return emptyReading();
  const record = raw as { back?: unknown; sequential?: unknown; block?: unknown; sources?: unknown };
  const back = Array.isArray(record.back)
    ? record.back.map(placeOf).filter((place): place is PanePlace => place !== null).slice(-PANE_BACK_LIMIT)
    : [];
  const sources = record.sources !== null && typeof record.sources === "object" && !Array.isArray(record.sources)
    ? record.sources as Record<string, unknown>
    : null;
  return { back, sequential: record.sequential ?? null, block: record.block ?? null, sources };
}

export function remember(reading: PaneReading, place: PanePlace): PaneReading {
  return { ...reading, back: [...reading.back, place].slice(-PANE_BACK_LIMIT) };
}

export function recall(reading: PaneReading): { reading: PaneReading; place: PanePlace } | null {
  if (reading.back.length === 0) return null;
  const place = reading.back[reading.back.length - 1];
  if (!place) return null;
  return { reading: { ...reading, back: reading.back.slice(0, -1) }, place };
}

/** Put a restored place back into the slot the view reads. */
export function restorePlace(reading: PaneReading, place: PanePlace): PaneReading {
  if (place.kind === "sequential") return { ...reading, sequential: place.state };
  if (place.kind === "block") return { ...reading, block: place.address };
  return reading;
}
