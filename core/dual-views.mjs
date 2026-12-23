#!/usr/bin/env node
// Build a self-contained offline dual-pane demo page showing one shared Project Canvas in two
// independent Canvas instances mounted in the same DOM (no iframes, same mountCanvas & core/state).
//   node core/dual-views.mjs <project.json> [--canvas <id>] [--left <blockId>] [--right <blockId>] [--out <dir>]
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
const inputArg = argv.find((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--")));
if (!inputArg) {
  console.error("usage: node core/dual-views.mjs <project.json> [--canvas <id>] [--left <blockId>] [--right <blockId>] [--out <dir>]");
  process.exit(2);
}

const input = resolve(inputArg);
const loaded = loadProject(input, { resolve: true });
if (loaded.errors.length) {
  for (const e of loaded.errors) console.error(e);
  process.exit(1);
}

const built = await projectPageData(loaded.model);
if (built.errors.length) {
  for (const e of built.errors) console.error(e);
  process.exit(1);
}

const canvasId = opt("--canvas") || loaded.model.canvases[0]?.id || "";
const leftFocus = opt("--left") || null;
const rightFocus = opt("--right") || null;
const outDir = resolve(opt("--out") || join(dirname(input), "out-dual"));

const escTitle = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const safeJson = v => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

const template = readFileSync(join(CORE, "dual-views.html"), "utf8");
const html = template
  .replace("__TITLE__", () => escTitle(`${loaded.model.project.title} · Independent Views`))
  .replace("/*__STYLES__*/", () => frontendStyles())
  .replace("/*__DATA__*/null", () => safeJson(built.data))
  .replace("/*__CONFIG__*/null", () => safeJson({ canvas: canvasId, left: leftFocus, right: rightFocus }))
  .replace("/*__FRONTEND__*/", () => frontendScript());

mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, "index.html");
writeFileSync(outFile, html);
console.log(`dual-views ${loaded.model.project.id} (${canvasId}): ${built.data.blocks.length} blocks`);
console.log(`→ ${outFile}`);
