#!/usr/bin/env node
// Build a workspace start page: node core/workspace.mjs <workspace.json> [--out <dir>]
// Default --out: <workspace folder>/out. Open <out>/index.html from disk.
import { dirname, join, resolve } from "node:path";
import { buildWorkspace } from "./lib/workspace.mjs";

const argv = process.argv.slice(2);
const file = argv.find(a => !a.startsWith("--")), oi = argv.indexOf("--out");
if (!file) { console.log("usage: node core/workspace.mjs <workspace.json> [--out <dir>]"); process.exit(2); }
const out = resolve(oi >= 0 ? argv[oi + 1] : join(dirname(resolve(file)), "out"));
const r = buildWorkspace(resolve(file), out);
if (r.errors.length) { console.error(`${file}: ${r.errors.length} problem(s)\n  ` + r.errors.join("\n  ")); process.exit(1); }
console.log(`workspace ${r.data.id}: ${r.data.projects.map(p => `${p.id} (${p.canvases.map(c => c.id).join(", ")})`).join("; ")}; ${r.reviews.length} reviews built\n→ ${r.index}`);
