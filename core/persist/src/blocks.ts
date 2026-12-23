// Importing an agent's material as a block of a project: the checks and the texts, no file system (disk.ts does it).
//
//   <root>/<project>/blocks/<id>/…             the copy of the agent's folder (relative paths kept)
//   <root>/<project>/blocks/<id>/.import.json  canvas-import/1: which operation made this copy, and its fingerprint
//
// The block in project.json is { "id", "kind": "explain", "title", "file": "blocks/<id>/<entry>" }.
export const IMPORT_FORMAT = "canvas-import/1";
export const BLOCK_ID_RE = /^[A-Z]\d{1,6}$/;
const OP_RE = /^[\w.:~-]{1,120}$/;
export const IMPORT_LIMITS = { files: 500, bytes: 25 * 1024 * 1024, depth: 8, segment: 120 };

export interface ImportFile { path: string; bytes: Uint8Array }
export interface ImportRequest {
  /** The operation id: a retry uses the same one. */
  id: string;
  project: string;
  /** The block to create or update; absent = a new block with a free id. */
  block?: string;
  title: string;
  /** The HTML file shown as the block, one of files. */
  entry: string;
  files: ImportFile[];
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** A relative path that stays inside its folder: no "..", no hidden or empty parts, no backslashes or controls. */
export function safeRelPath(p: string): boolean {
  if (typeof p !== "string" || !p || p.length > 600 || p.startsWith("/")) return false;
  const parts = p.split("/");
  if (parts.length > IMPORT_LIMITS.depth) return false;
  // eslint-disable-next-line no-control-regex
  return parts.every(s => s.length > 0 && s.length <= IMPORT_LIMITS.segment && !s.startsWith(".") && !/[\\\u0000-\u001f:*?"<>|]/.test(s));
}

export function checkImport(v: unknown): { ok: true; req: ImportRequest } | { ok: false; message: string } {
  const bad = (message: string) => ({ ok: false as const, message });
  if (!isObj(v)) return bad("an import must be an object");
  for (const k of Object.keys(v)) if (!["id", "project", "block", "title", "entry", "files"].includes(k)) return bad(`unknown field "${k}"`);
  if (typeof v.id !== "string" || !OP_RE.test(v.id)) return bad(`"id" must be 1–120 of [A-Za-z0-9_.:~-]`);
  if (typeof v.project !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(v.project)) return bad(`"project" is not a project id`);
  if (v.block !== undefined && (typeof v.block !== "string" || !BLOCK_ID_RE.test(v.block))) return bad(`"block" must be an id like E7`);
  if (typeof v.title !== "string" || !v.title.trim() || v.title.length > 200) return bad(`a block needs a "title"`);
  if (!Array.isArray(v.files) || !v.files.length) return bad(`"files" must list the files of the material`);
  if (v.files.length > IMPORT_LIMITS.files) return bad(`at most ${IMPORT_LIMITS.files} files`);
  const seen = new Set<string>();
  let total = 0;
  const files: ImportFile[] = [];
  for (const f of v.files) {
    if (!isObj(f) || typeof f.path !== "string" || !(f.bytes instanceof Uint8Array)) return bad(`each file is { "path", "bytes" }`);
    if (!safeRelPath(f.path)) return bad(`the path ${JSON.stringify(f.path)} leaves the material's folder or is hidden`);
    // One name per file whatever the case: a case-insensitive disk must not merge two of them.
    const low = f.path.toLowerCase();
    if (seen.has(low)) return bad(`${f.path} is listed twice`);
    seen.add(low);
    total += f.bytes.length;
    files.push({ path: f.path, bytes: f.bytes });
  }
  if (total > IMPORT_LIMITS.bytes) return bad(`the material is larger than ${IMPORT_LIMITS.bytes / 1024 / 1024} MiB`);
  if (typeof v.entry !== "string" || !/\.html?$/i.test(v.entry) || !files.some(f => f.path === v.entry)) return bad(`"entry" must be one of the files, an .html`);
  return { ok: true, req: { id: v.id, project: v.project, ...(v.block !== undefined ? { block: v.block } : {}), title: v.title.trim(), entry: v.entry, files } };
}

/** The marker inside a published copy: it ties the folder to the operation that made it. */
export interface ImportMarker { op: string; fp: string; title: string; entry: string }
export function encodeMarker(m: ImportMarker): string {
  return JSON.stringify({ format: IMPORT_FORMAT, ...m }, null, 2) + "\n";
}
export function decodeMarker(text: string | null): ImportMarker | null {
  if (text === null) return null;
  try {
    const v: unknown = JSON.parse(text);
    if (!isObj(v) || v.format !== IMPORT_FORMAT || typeof v.op !== "string" || typeof v.fp !== "string" || typeof v.title !== "string" || typeof v.entry !== "string") return null;
    return { op: v.op, fp: v.fp, title: v.title, entry: v.entry };
  } catch { return null; }
}

export const blockFile = (id: string, entry: string): string => `blocks/${id}/${entry}`;

/** The free id for a new imported block: E<n> after every E-number of the project and of blocks/. */
export function freeBlockId(taken: Iterable<string>): string {
  let n = 0;
  for (const t of taken) { const m = /^E(\d{1,6})$/.exec(t); if (m) n = Math.max(n, Number(m[1])); }
  return `E${n + 1}`;
}

export type EditResult = { ok: true; text: string; updated: boolean; same: boolean } | { ok: false; message: string };

/**
 * project.json with the block added or replaced. Only a block that an import made (an explain whose file is under
 * blocks/<id>/) can be replaced: a block written by hand is never overwritten.
 */
export function withImportedBlock(projectText: string, id: string, title: string, file: string): EditResult {
  let raw: unknown;
  try { raw = JSON.parse(projectText); } catch (e) { return { ok: false, message: `project.json: ${e instanceof Error ? e.message : String(e)}` }; }
  if (!isObj(raw)) return { ok: false, message: "project.json must be an object" };
  const blocks = raw.blocks === undefined ? [] : raw.blocks;
  if (!Array.isArray(blocks)) return { ok: false, message: "project.json: blocks must be a list" };
  const entry = { id, kind: "explain", title, file };
  const i = blocks.findIndex(b => isObj(b) && b.id === id);
  let updated = false, same = false;
  if (i >= 0) {
    const was = blocks[i] as Record<string, unknown>;
    if (was.kind !== "explain" || typeof was.file !== "string" || !was.file.startsWith(`blocks/${id}/`)) {
      return { ok: false, message: `block ${id} was not made by an import; it is not replaced` };
    }
    same = was.title === title && was.file === file && Object.keys(was).length === 4;
    updated = true;
  }
  const next = i >= 0 ? blocks.map((b, k) => (k === i ? entry : b)) : [...blocks, entry];
  return { ok: true, text: JSON.stringify({ ...raw, blocks: next }, null, 2) + "\n", updated, same };
}
