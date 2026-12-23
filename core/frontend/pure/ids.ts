// Pure command/pin id generators and one-time legacy localStorage import payload builder.
// No DOM, no storage, no globals; tested directly in Node.
import type { Pos } from "./types.js";

const BLOCK_RE = /^(?:[a-z][a-z0-9_-]{0,63}\/)?[A-Z]\d{1,6}$/;

/** Short, canvas-name-independent command id (always <= 120 chars, valid ID_RE). */
export function opId(): string {
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12).padEnd(10, "0")}`;
}

/** Short pin id (always <= 60 chars, valid PIN_RE). */
export function pinId(): string {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;
}

export interface LegacyPinInput {
  x: number;
  y: number;
  note: string;
}

export interface LegacyImportPayload {
  positions: Record<string, Pos>;
  pins: LegacyPinInput[];
}

export interface LegacyImportOptions {
  /** True when an earlier version already migrated KEY_LAYOUT coordinates (do not re-apply them). */
  oldPositionsDone: boolean;
  validBlocks: ReadonlySet<string>;
  hasManual: (blockId: string) => boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Build a validated payload for a single `import.legacy` command from legacy KEY_LAYOUT and KEY_PINS.
 * Returns null when there is nothing to import (avoids bumping canvas rev unnecessarily).
 */
export function buildLegacyImportPayload(
  rawLayout: unknown,
  rawPins: unknown,
  opts: LegacyImportOptions,
): LegacyImportPayload | null {
  const positions: Record<string, Pos> = {};
  if (!opts.oldPositionsDone && isObj(rawLayout)) {
    for (const [id, p] of Object.entries(rawLayout)) {
      if (!BLOCK_RE.test(id) || !opts.validBlocks.has(id) || opts.hasManual(id)) continue;
      if (!isObj(p)) continue;
      const x = p.x;
      const y = p.y;
      if (typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)) {
        positions[id] = { x: Math.round(x), y: Math.round(y) };
      }
    }
  }
  const pins: LegacyPinInput[] = [];
  if (Array.isArray(rawPins)) {
    for (const item of rawPins) {
      if (!isObj(item)) continue;
      const x = item.x;
      const y = item.y;
      if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      const note = typeof item.note === "string" ? item.note.slice(0, 2000) : "";
      pins.push({ x: Math.round(x), y: Math.round(y), note });
    }
  }
  if (!Object.keys(positions).length && !pins.length) return null;
  return { positions, pins };
}
