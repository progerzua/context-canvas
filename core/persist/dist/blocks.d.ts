export declare const IMPORT_FORMAT = "canvas-import/1";
export declare const BLOCK_ID_RE: RegExp;
export declare const IMPORT_LIMITS: {
    files: number;
    bytes: number;
    depth: number;
    segment: number;
};
export interface ImportFile {
    path: string;
    bytes: Uint8Array;
}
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
/** A relative path that stays inside its folder: no "..", no hidden or empty parts, no backslashes or controls. */
export declare function safeRelPath(p: string): boolean;
export declare function checkImport(v: unknown): {
    ok: true;
    req: ImportRequest;
} | {
    ok: false;
    message: string;
};
/** The marker inside a published copy: it ties the folder to the operation that made it. */
export interface ImportMarker {
    op: string;
    fp: string;
    title: string;
    entry: string;
}
export declare function encodeMarker(m: ImportMarker): string;
export declare function decodeMarker(text: string | null): ImportMarker | null;
export declare const blockFile: (id: string, entry: string) => string;
/** The free id for a new imported block: E<n> after every E-number of the project and of blocks/. */
export declare function freeBlockId(taken: Iterable<string>): string;
export type EditResult = {
    ok: true;
    text: string;
    updated: boolean;
    same: boolean;
} | {
    ok: false;
    message: string;
};
/**
 * project.json with the block added or replaced. Only a block that an import made (an explain whose file is under
 * blocks/<id>/) can be replaced: a block written by hand is never overwritten.
 */
export declare function withImportedBlock(projectText: string, id: string, title: string, file: string): EditResult;
