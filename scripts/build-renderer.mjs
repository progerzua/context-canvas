#!/usr/bin/env node
// Release-time only: bundle the real CLI, replacing its development asset provider
// with data. The resulting ES module needs only Node (and Git for Git sources).
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as assets from "../core/lib/render-assets.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const output = resolve(process.argv[2] || "dist/renderer");
const contents = Object.entries(assets)
  .map(([name, get]) => `export function ${name}() { return ${JSON.stringify(get())}; }`)
  .join("\n");
const result = await build({
  absWorkingDir: root,
  entryPoints: ["core/build.mjs"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  write: false,
  metafile: true,
  plugins: [{
    name: "embedded-canvas-assets",
    setup(builder) {
      builder.onLoad({ filter: /[/\\]render-assets\.mjs$/ }, () => ({ contents, loader: "js" }));
    },
  }],
});

// Fail packaging if a future CLI change introduces a runtime package dependency.
for (const output of Object.values(result.metafile.outputs)) {
  for (const dependency of output.imports) {
    if (!dependency.path.startsWith("node:")) throw new Error(`Unexpected renderer import: ${dependency.path}`);
  }
}
mkdirSync(output, { recursive: true });
const file = join(output, "canvas-build.mjs");
writeFileSync(file, result.outputFiles[0].contents);
console.log(file);
