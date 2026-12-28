// core/frontend/pure/*.ts reach core/state at run time as "../../state/dist/<m>.js". The sources resolve that to
// core/state/dist; the compiled core/frontend/dist/pure/*.js that Node tests load resolve it one folder deeper, to
// core/frontend/state/dist/<m>.js, which must forward to the real module. Without that bridge a pure module that
// works in the browser fails to load in Node with ERR_MODULE_NOT_FOUND. Type-only imports are erased and need none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), "..", "frontend");
const PURE = join(FRONTEND, "pure");

/** Runtime imports of core/state from one pure source: [module, statement]. `import type` is left out. */
export function stateRuntimeImports(src) {
  const out = [];
  for (const m of src.matchAll(/^import\s+(?!type\b)([^;]*?)\s+from\s+"\.\.\/\.\.\/state\/dist\/([\w-]+)\.js";/gms)) out.push([m[2], m[0]]);
  return out;
}

test("the scan sees runtime imports, single and multi-line, and leaves type-only imports out", () => {
  const src = 'import type { A } from "../../state/dist/links.js";\nimport { b, type C } from "../../state/dist/reading.js";\nimport {\n  d,\n} from "../../state/dist/address.js";\nimport { e } from "./types.js";\n';
  assert.deepEqual(stateRuntimeImports(src).map(x => x[0]), ["reading", "address"]);
});

test("every runtime import of core/state from a pure module has its bridge for the compiled tree", () => {
  const missing = [];
  for (const f of readdirSync(PURE).filter(f => f.endsWith(".ts"))) {
    for (const [mod] of stateRuntimeImports(readFileSync(join(PURE, f), "utf8"))) {
      const bridge = join(FRONTEND, "state", "dist", `${mod}.js`);
      const line = `export * from "../../../state/dist/${mod}.js";`;
      if (!existsSync(bridge) || !readFileSync(bridge, "utf8").split("\n").includes(line)) {
        missing.push(`pure/${f} imports ../../state/dist/${mod}.js at run time: add core/frontend/state/dist/${mod}.js ` +
          `containing ${line} (copy the comment of a bridge already there), or make the import "import type"`);
      }
    }
  }
  assert.deepEqual(missing, []);
});
