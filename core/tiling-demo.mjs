#!/usr/bin/env node
// Build the tiling-manager demo: several public projects, one LocalStore each, mounted by mountTilingHost.
//   node core/tiling-demo.mjs <project.json> [more project.json] [--out <dir>]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject, projectPageData } from "./lib/project.mjs";
import { frontendScript, frontendStyles } from "./lib/render.mjs";

const CORE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = name => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
};
const inputs = argv.filter((arg, i) => !arg.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--")));
if (!inputs.length) {
  console.error("usage: node core/tiling-demo.mjs <project.json> [more.json] [--out <dir>]");
  process.exit(2);
}

const pages = [];
for (const inputArg of inputs) {
  const loaded = loadProject(resolve(inputArg), { resolve: true });
  if (loaded.errors.length) {
    for (const e of loaded.errors) console.error(e);
    process.exit(1);
  }
  const built = await projectPageData(loaded.model);
  if (built.errors.length) {
    for (const e of built.errors) console.error(e);
    process.exit(1);
  }
  pages.push(built.data);
}

const outDir = resolve(opt("--out") || "examples/tiling/out");
const safeJson = v => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const html = readFileSync(join(CORE, "tiling-demo.html"), "utf8")
  .replace("__TITLE__", "Панелі")
  .replace("/*__STYLES__*/", () => frontendStyles())
  .replace("/*__PROJECTS__*/[]", () => safeJson(pages))
  .replace("/*__FRONTEND__*/", () => frontendScript());

mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, "index.html");
writeFileSync(outFile, html);
console.log(`tiling demo: ${pages.map(p => p.project.id).join(", ")} (${pages.reduce((n, p) => n + p.blocks.length, 0)} blocks)`);
console.log(`→ ${outFile}`);
