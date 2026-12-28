#!/usr/bin/env node
// Release-time only: bundle the real CLI, replacing its development asset provider
// with data. The resulting ES module needs only Node (and Git for Git sources).
import { build } from "esbuild";
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as assets from "../core/lib/render-assets.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
// usage: build-renderer.mjs [out dir] [--licenses]   --licenses also writes LICENSE-<package>.txt for every npm
// package the bundle includes (the release ZIP ships them; a plain build writes canvas-build.mjs only).
const args = process.argv.slice(2);
const withLicenses = args.includes("--licenses");
const output = resolve(args.find(a => !a.startsWith("--")) || "dist/renderer");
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
// The npm packages bundled into the renderer: each must bring its license text into the release.
const packages = [...new Set(Object.keys(result.metafile.inputs).flatMap(p => {
  const m = p.match(/(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//);
  return m ? [m[1]] : [];
}))].sort();
const licenseOf = name => {
  const dir = join(root, "node_modules", name);
  const file = existsSync(dir) ? readdirSync(dir).find(f => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f)) : undefined;
  if (!file) throw new Error(`The bundled package ${name} has no license file to ship`);
  return join(dir, file);
};
const licenses = packages.map(name => [name, licenseOf(name)]);
mkdirSync(output, { recursive: true });
const file = join(output, "canvas-build.mjs");
writeFileSync(file, result.outputFiles[0].contents);
if (withLicenses) for (const [name, from] of licenses) copyFileSync(from, join(output, `LICENSE-${name.replace("/", "-")}.txt`));
console.log(file);
console.log(`bundled packages: ${packages.join(", ") || "none"}`);
