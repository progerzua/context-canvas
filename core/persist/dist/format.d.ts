import type { CanvasState, Result } from "../../state/dist/commands.js";
export declare const CANVAS_FILE_FORMAT = "canvas-state/1";
/** A canvas with tours of its own. A canvas without tours is written as canvas-state/1, byte for byte as before. */
export declare const CANVAS_FILE_FORMAT_TOURS = "canvas-state/2";
export declare const STORE_FILE_FORMAT = "canvas-store/1";
export declare const PROJECT_FILE_FORMAT = "canvas-project/1";
/** Project and canvas ids, as in core/state (also the file and folder names, so no path can be smuggled in). */
export declare const KEY_RE: RegExp;
export declare const isKey: (v: unknown) => v is string;
/** One answered command id, kept next to the data it changed. seq orders all ids of the store across files. */
export interface StoredDone {
    id: string;
    seq: number;
    fp: string;
    result: Result;
}
export interface CanvasFile {
    state: CanvasState;
    order: number | null;
    done: StoredDone[];
}
/** The answer of a block import (block.import is not a core/state command: it changes the project's catalog). */
export type ImportResult = {
    ok: true;
    kind: "block.import";
    id: string;
    project: string;
    block: string;
    updated: boolean;
} | {
    ok: false;
    kind: "block.import";
    id: string;
    reason: ImportRefusal;
    message: string;
};
export type ImportRefusal = "bad-command" | "unknown-project" | "id-reused" | "not-importable" | "invalid" | "conflict" | "storage"
/** Applied (the block is in the project), but its answer could not be stored: send the same operation again. */
 | "unrecorded";
export interface StoredImport {
    id: string;
    seq: number;
    fp: string;
    result: ImportResult;
}
export interface StoreFile {
    order: number | null;
    done: StoredDone[];
    imports: StoredImport[];
}
export type Decoded<T> = {
    ok: true;
    value: T;
} | {
    ok: false;
    errors: string[];
};
/** A canvas file. blocks: the project's block ids; a placement of any other block is an error, never dropped. */
export declare function decodeCanvasFile(text: string, where: string, expectId: string, blocks: ReadonlySet<string>): Decoded<CanvasFile>;
export declare function encodeCanvasFile(id: string, c: CanvasState, order: number | null, done: readonly StoredDone[]): string;
export declare function decodeStoreFile(text: string, where: string): Decoded<StoreFile>;
export declare function encodeStoreFile(order: number | null, done: readonly StoredDone[], imports?: readonly StoredImport[]): string;
/** project.json of a project made by project.create: a name and no canvases yet (canvas files add them). */
export declare function encodeNewProject(id: string, title: string): string;
