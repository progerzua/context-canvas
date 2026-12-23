// Browser/bundle binding of pure/store.ts to the real core/state/commands.ts kernel.
import {
  canvasKey,
  commit,
  own,
  seed,
  snapshot,
  validateCommand,
  type Catalog,
  type StoreState,
} from "../state/dist/commands.js";
import {
  PortDisposedError,
  createLocalStoreWith,
  createProjectLocalStoreWith,
  type CanvasStatePort,
  type CommandOutcome,
  type LocalStore,
  type LocalStoreOptions,
  type StateKernel,
} from "./pure/store.js";
import type { ProjectCanvasDesc } from "./pure/types.js";

const KERNEL: StateKernel = { validateCommand, commit, snapshot, canvasKey, own, seed };

export function createLocalStore(
  initialState: StoreState,
  catalog: Catalog,
  opts: LocalStoreOptions = {},
): LocalStore {
  return createLocalStoreWith(KERNEL, initialState, catalog, opts);
}

export function createProjectLocalStore(
  project: { id: string; title: string; canvases: readonly ProjectCanvasDesc[] },
  blockIds: readonly string[],
  opts: LocalStoreOptions = {},
): LocalStore {
  return createProjectLocalStoreWith(KERNEL, project, blockIds, opts);
}

export { PortDisposedError };
export type { CanvasStatePort, CommandOutcome, LocalStore, LocalStoreOptions, StateKernel };
