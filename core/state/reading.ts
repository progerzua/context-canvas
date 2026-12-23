// The shared contract of reading a Collection: the addresses a reader moves between (a block, a step, one
// target of an old group step), the origin a block address expects of its material, and the state a Sequential
// view hands its host to come back to the same place. Pure: no DOM, no git, no file system.
//
// Origin is fixed when an address is made: `expected` is what the material was when the reader saw it. Whoever
// shows the material later compares that with what it shows now (the full SHA, never the short display stamp)
// and says so when they differ; nothing is matched by file name.

import type { CollectionRef, StepAddress } from "./collection.js";

export type { CollectionRef, StepAddress } from "./collection.js";

// ---------- origin ----------

/**
 * Where a block's material comes from. namespace: "" for the project's own blocks, else the import's name.
 * sourceId: the source's name in its description; null for text written into the description (inline content,
 * an explanation, a comment). sha: the full 40-hex commit for a git source; null for a folder or inline text,
 * where no revision is checked.
 */
export interface Provenance { namespace: string; sourceId: string | null; path: string; sha: string | null }

/** What normalizeProvenance needs: a block of a loaded project and, for git, the commit its head resolved to. */
export interface ProvenanceInput {
  /** "" for the project's own blocks. */
  ns: string;
  /** The block's origin as core/lib/describe.mjs gives it (git, dir, inline) or undefined (explain, comment). */
  origin: unknown;
  /**
   * The full SHA the git source's head resolved to (git rev-parse), for a model loaded without reading code.
   * Omitted: the origin's own sha, as core/lib/source.mjs resolveModel confirms it. Ignored for other origins.
   */
  headSha?: string | null;
}

export type Result<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export const SHA_RE = /^[0-9a-f]{40}$/;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * The one origin of a block. A git block needs its head's full SHA: without it the result is an error, never a
 * guessed or shortened revision. A folder or inline block has sha null.
 */
export function normalizeProvenance(input: ProvenanceInput): Result<Provenance> {
  const { ns, origin } = input;
  if (typeof ns !== "string") return { ok: false, errors: ["provenance: ns must be a string"] };
  if (origin === undefined || origin === null) return { ok: true, value: { namespace: ns, sourceId: null, path: "", sha: null } };
  if (!isObj(origin) || typeof origin.type !== "string") return { ok: false, errors: ["provenance: origin without a type"] };
  const path = typeof origin.path === "string" ? origin.path : "";
  switch (origin.type) {
    case "inline":
      return { ok: true, value: { namespace: ns, sourceId: null, path, sha: null } };
    case "dir":
      if (typeof origin.source !== "string") return { ok: false, errors: ["provenance: a folder origin without its source"] };
      return { ok: true, value: { namespace: ns, sourceId: origin.source, path, sha: null } };
    case "git": {
      if (typeof origin.source !== "string") return { ok: false, errors: ["provenance: a git origin without its source"] };
      if (!path) return { ok: false, errors: ["provenance: a git origin without its path"] };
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

/** Why shown material is not what an address expects. */
export type ProvenanceMismatch = "namespace" | "source" | "path" | "revision";

/**
 * Compare the origin an address expects with the origin of the material shown now (on open, Back and reload).
 * A revision is compared only when the address expects one (git); then the shown material must have the same
 * full SHA. The display stamp plays no part.
 */
export function compareProvenance(expected: Provenance, actual: Provenance): { ok: true } | { ok: false; reason: ProvenanceMismatch } {
  const no = (reason: ProvenanceMismatch) => ({ ok: false as const, reason });
  if (expected.namespace !== actual.namespace) return no("namespace");
  if (expected.sourceId !== actual.sourceId) return no("source");
  if (expected.path !== actual.path) return no("path");
  if (expected.sha !== null && expected.sha !== actual.sha) return no("revision");
  return { ok: true };
}

// ---------- addresses ----------

export interface LineRange { a: number; b: number }

/**
 * One block of a Collection as a reader points at it: the block (its full gid, namespace included), the lines
 * (inclusive) or null for the whole block, and the origin expected when the address was made.
 * expected is required: text without git is a Provenance with sha null, never a missing one. When the origin of
 * a target cannot be resolved (normalizeProvenance gives ok: false), no address is made for it: the target shows
 * why and offers no "open beside"; its step stays readable.
 * step: the step the reader came from. target: for a step of an old tour (a group), the target's position in the
 * step's targets (0-based), which tells apart two targets of one step; absent for an own tour's single step.
 */
export interface BlockAddress extends CollectionRef {
  block: string;
  range: LineRange | null;
  step?: StepAddress;
  target?: number;
  expected: Provenance;
}

/** What a Sequential view reads: every member once, or one tour (an own tour id, or "ns/tour" for an old one). */
export type ReadingSource = { kind: "all" } | { kind: "tour"; tour: string };

/** The targets of an old group step, in order: what its position meant when the state was saved. */
export interface GroupShape { targets: { block: string; range: LineRange | null }[] }

/**
 * What a Sequential view gives its host to come back after a remount or a reload. Kept by the host per pane,
 * project, collection and view (and, for the article, per reading source).
 * key: the visible element — a member's gid for "all", a step's occurrence for a tour; null at the top.
 * offset: the element's distance from the top of the panel, in CSS pixels.
 * order: the keys in reading order when saved, to find the nearest neighbour if the element is gone.
 * group: for an old tour, the shape of the step at key; a different group under the same number is not it.
 */
export interface SequentialState {
  v: 1;
  ref: CollectionRef;
  source: ReadingSource;
  key: string | null;
  offset: number;
  order: string[];
  group: GroupShape | null;
}

const LIMIT = 10_000;
const isKey = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 400;
const isRange = (v: unknown): v is LineRange =>
  isObj(v) && Number.isInteger(v.a) && Number.isInteger(v.b) && (v.a as number) >= 1 && (v.a as number) <= (v.b as number);

/**
 * Read a saved state back (the host keeps it as opaque JSON). Anything damaged or of another version gives null, so the view opens at the top
 * instead of failing; it never throws.
 */
export function parseSequentialState(raw: unknown): SequentialState | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const ref = raw.ref, source = raw.source;
  if (!isObj(ref) || !isKey(ref.project) || !isKey(ref.collection)) return null;
  let src: ReadingSource;
  if (isObj(source) && source.kind === "all") src = { kind: "all" };
  else if (isObj(source) && source.kind === "tour" && isKey(source.tour)) src = { kind: "tour", tour: source.tour };
  else return null;
  if (!(raw.key === null || isKey(raw.key))) return null;
  if (typeof raw.offset !== "number" || !Number.isFinite(raw.offset)) return null;
  if (!Array.isArray(raw.order) || raw.order.length > LIMIT || !raw.order.every(isKey)) return null;
  let group: GroupShape | null = null;
  if (raw.group !== null && raw.group !== undefined) {
    const g = raw.group;
    if (!isObj(g) || !Array.isArray(g.targets) || g.targets.length > LIMIT) return null;
    const targets: GroupShape["targets"] = [];
    for (const t of g.targets as unknown[]) {
      if (!isObj(t) || !isKey(t.block) || !(t.range === null || isRange(t.range))) return null;
      targets.push({ block: t.block, range: t.range === null ? null : { a: (t.range as LineRange).a, b: (t.range as LineRange).b } });
    }
    group = { targets };
  }
  return {
    v: 1, ref: { project: ref.project, collection: ref.collection }, source: src,
    key: raw.key as string | null, offset: raw.offset, order: [...raw.order as string[]], group,
  };
}

/** Two group shapes are the same group: the same targets, in the same order, with the same lines. */
export function sameGroup(x: GroupShape, y: GroupShape): boolean {
  return x.targets.length === y.targets.length && x.targets.every((t, i) => {
    const u = y.targets[i]!;
    return t.block === u.block && (t.range === null ? u.range === null : u.range !== null && t.range.a === u.range.a && t.range.b === u.range.b);
  });
}
