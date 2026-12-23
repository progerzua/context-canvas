#!/usr/bin/env node
// Build the projects start page: node core/projects.mjs <project.json>... [--out <dir>] [--title <text>] [--id <id>]
import { resolve } from "node:path";
import { buildProjectsApp } from "./lib/projectsapp.mjs";

const argv = process.argv.slice(2), opt = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const files = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--")));
if (!files.length) { console.log("usage: node core/projects.mjs <project.json>... [--out <dir>] [--title <text>] [--id <id>]"); process.exit(2); }
const out = resolve(opt("--out") || "out/projects");
const r = await buildProjectsApp(files.map(f => resolve(f)), out, { id: opt("--id") || "projects", title: opt("--title") || "Проєкти" });
if (r.errors.length) { console.error(`${r.errors.length} problem(s)\n  ` + r.errors.join("\n  ")); process.exit(1); }
console.log(`${r.app.projects.length} projects: ${r.app.projects.map(p => `${p.id} (${p.canvases.map(c => c.id).join(", ")})`).join("; ")}\n→ ${r.index}`);
