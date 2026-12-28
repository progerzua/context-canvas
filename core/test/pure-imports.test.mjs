// core/frontend/pure/*.ts reach core/state at run time as "../../state/dist/<m>.js". The sources resolve that to
// core/state/dist; the compiled core/frontend/dist/pure/**/*.js that Node tests load resolve it one folder deeper, to
// core/frontend/state/dist/<m>.js, which must forward to the real module. Without that bridge a pure module that
// works in the browser fails to load in Node with ERR_MODULE_NOT_FOUND.
//
// The test loads every compiled pure module, so any way of writing the import counts (quotes, export … from, a
// side-effect import, a subfolder), and type-only imports, which TypeScript erased, never do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), "..", "frontend");
const DIST = join(FRONTEND, "dist", "pure");

const files = (d) => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : p.endsWith(".js") ? [p] : []; });

test("every compiled pure module loads in Node; a runtime import of core/state has its bridge", async () => {
  const all = files(DIST);
  assert.ok(all.length >= 15, `compiled pure modules found in ${relative(FRONTEND, DIST)} (run npm run build:frontend)`);
  const problems = [];
  for (const f of all) {
    try { await import(pathToFileURL(f).href); }
    catch (e) {
      const m = String(e && e.message).match(/frontend[\\/]state[\\/]dist[\\/]([\w.-]+)\.js/);
      problems.push(m
        ? `${relative(FRONTEND, f)} imports core/state/dist/${m[1]}.js at run time: add core/frontend/state/dist/${m[1]}.js containing ` +
          `export * from "../../../state/dist/${m[1]}.js"; (copy the comment of a bridge already there), or make the import "import type"`
        : `${relative(FRONTEND, f)} does not load: ${e && e.message}`);
    }
  }
  assert.deepEqual(problems, []);
});
