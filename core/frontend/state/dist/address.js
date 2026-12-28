// Test-tree bridge. Do not delete.
//
// core/frontend/pure/*.ts import core/state at run time as "../../state/dist/<module>.js". From the sources that path
// is core/state/dist (esbuild bundles and the typecheck read it there; they never see this file). Node tests load the
// compiled core/frontend/dist/pure/*.js, one folder deeper, where the same path lands here. This file forwards to the
// real module so both trees resolve one implementation. core/test/pure-imports.test.mjs fails if a runtime import of
// core/state from pure has no such bridge. The released renderer and the pages never include it.
export * from "../../../state/dist/address.js";
