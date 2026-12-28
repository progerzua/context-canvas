#!/usr/bin/env node
// Check a project description: node core/project.mjs <project.json> [--no-resolve]
// Prints its blocks by namespace, the links that cross namespaces, and each canvas's placements.
import { resolve } from "node:path";
import { loadProject } from "./lib/project.mjs";
import { formatWritten } from "./state/dist/address.js";

const argv = process.argv.slice(2), file = argv.find(a => !a.startsWith("--"));
if (!file) { console.log("usage: node core/project.mjs <project.json> [--no-resolve]"); process.exit(2); }
const r = loadProject(resolve(file), { resolve: !argv.includes("--no-resolve") });
if (r.errors.length) { console.error(`${file}: ${r.errors.length} problem(s)\n  ` + r.errors.join("\n  ")); process.exit(1); }
const m = r.model, by = {};
for (const b of m.blocks) (by[b.ns || "(project)"] ||= []).push(b.id);
console.log(`project ${m.project.id} "${m.project.title}": ${m.blocks.length} blocks`);
for (const [ns, ids] of Object.entries(by)) console.log(`  ${ns}: ${ids.join(" ")}`);
const cross = m.links.filter(l => (l.from.split("/")[0] !== l.to.split("/")[0]) && (l.from.includes("/") || l.to.includes("/")));
console.log(`links: ${m.links.length}, across namespaces: ${cross.map(l => `${l.from}→${formatWritten({ block: l.to, a: l.a, b: l.b })}`).join(", ") || "none"}`);
for (const c of m.canvases) console.log(`canvas ${c.id} "${c.title}": ${c.placements.map(p => p.block + (p.x !== undefined ? `@${p.x},${p.y}` : "")).join(" ")}`);
const shared = m.blocks.filter(b => m.canvases.filter(c => c.placements.some(p => p.block === b.gid)).length > 1).map(b => b.gid);
console.log(`on more than one canvas: ${shared.join(" ") || "none"}`);
