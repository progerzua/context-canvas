import { type CanvasSnapshot, type Catalog, type Result, type StoreState } from "../../state/dist/commands.js";
import { type ImportResult } from "./format.js";
/** The file system, as the adapter needs it. Paths are absolute, "/"-separated. */
export interface FsOps {
    /** File text, or null if there is no such file. */
    readText(path: string): string | null;
    /** Entries of a folder, or null if there is no such folder. */
    list(path: string): {
        name: string;
        dir: boolean;
    }[] | null;
    /** Create a new file with this text and flush it to disk (fails if it exists). */
    writeFile(path: string, text: string): void;
    /** The same for bytes. */
    writeBytes(path: string, bytes: Uint8Array): void;
    rename(from: string, to: string): void;
    /** Create a folder and its parents (no error if it exists). */
    mkdir(path: string): void;
    /** Remove a file or a folder tree; a missing one is fine. */
    remove(path: string): void;
    /** Flush a folder's entries (after a rename), best effort. */
    syncDir(path: string): void;
}
/** What the adapter needs from core/lib/project.mjs loadProject (injected: that module is plain JavaScript). */
export interface ProjectModelLite {
    project: {
        id: string;
        title: string;
    };
    blocks: readonly {
        gid: string;
    }[];
    canvases: readonly {
        id: string;
        title: string;
        placements: readonly {
            block: string;
            x?: number;
            y?: number;
        }[];
    }[];
}
export type LoadProject = (projectJson: string) => {
    model: ProjectModelLite | null;
    errors: string[];
};
/**
 * The lines each block of a project shows, read only when a command needs them (a tour step with a range): a load or
 * a reload never reads code.
 * - key: what the lines depend on, as far as it can be told cheaply; volatile: the code can change without the key
 *   changing (a plain folder, a ref that cannot be resolved), so such lines are never kept: read for every command.
 * - read: the lines by block id; a block left out has none (its code cannot be read), so a new range on it is bad-lines.
 */
export interface LineSource {
    key(projectJson: string): {
        key: string;
        volatile: boolean;
    };
    read(projectJson: string): Record<string, number[]>;
}
export interface DiskStoreOptions {
    fs: FsOps;
    loadProject: LoadProject;
    /** A unique part of temp names (tests make it predictable). */
    tmpTag?: () => string;
    /** Where the lines of a project's blocks come from (for the ranges of tour steps). Without it no block has lines. */
    lines?: LineSource;
    /** A content hash (sha-256 hex in Node), for the fingerprint of an import. */
    hash?: (bytes: Uint8Array) => string;
}
export interface Outcome {
    result: Result;
    snapshot: CanvasSnapshot | null;
}
export interface DiskStore {
    readonly root: string;
    /** Projects that could not be opened, each with its reasons. They are left untouched on disk. */
    readonly problems: readonly string[];
    getState(): StoreState;
    getCatalog(): Catalog;
    getSnapshot(project: string, canvas: string): CanvasSnapshot | null;
    /** Validate, apply and write one command. The answer comes after the write; a failed write is a "storage" refusal. */
    commit(raw: unknown): Outcome;
    /**
     * Import an agent's material as a block (create, or update an imported one). The answer counts only once the block
     * is in the catalog; a retry of the same id finishes an import a crash left half done.
     */
    importBlock(raw: unknown): ImportResult;
}
/** project.create on disk always starts an empty project with blocks of its own: it names this set. */
export declare const NEW_PROJECT_SET = "new";
export declare const TMP_PREFIX = ".tmp-";
export declare function openDiskStore(rootPath: string, opts: DiskStoreOptions): DiskStore;
