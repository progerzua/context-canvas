// Test-tree bridge: core/frontend/pure/*.ts imports "../../state/dist/diff.js", which resolves to
// core/state/dist from source (esbuild) and to this folder from compiled core/frontend/dist/pure (Node tests).
// Do not delete; core/test/pure-imports.test.mjs enforces this for every runtime import of core/state.
export * from "../../../state/dist/diff.js";
