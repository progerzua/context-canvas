// Build the projects start page: from project descriptions (canvas-project/1), one canvas page per project
// (all its blocks, so any of them can be placed) and the start page (core/projects.html) with the projects,
// their canvases and the block sets a new project can start from.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject, projectPageData } from "./project.mjs";
import { renderPage, stateScript } from "./render.mjs";

const CORE = join(dirname(fileURLToPath(import.meta.url)), "..");

export async function buildProjectsApp(files, out, { id = "projects", title = "Проєкти" } = {}) {
  const errors = [], sets = [], projects = [];
  const template = readFileSync(join(CORE, "template.html"), "utf8");
  for (const f of files) {
    const r = loadProject(f, { resolve: true });
    if (r.errors.length) { errors.push(...r.errors.map(e => `${f}: ${e}`)); continue; }
    const m = r.model;
    if (sets.some(s => s.id === m.project.id)) { errors.push(`${f}: project id "${m.project.id}" is already used`); continue; }
    const p = await projectPageData(m);
    if (p.errors.length) { errors.push(...p.errors.map(e => `${f}: ${e}`)); continue; }
    const dir = join(out, "sets", m.project.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.html"), renderPage(template, p.data));
    const label = b => b.title || b.label || (b.path ? b.path.split("/").pop() : "") || b.kind;
    sets.push({ id: m.project.id, title: m.project.title, page: `sets/${m.project.id}/index.html`,
      blocks: p.data.blocks.map(b => ({ id: b.id, kind: b.variant === "text" ? "text" : b.kind, title: label(b) })) });
    projects.push({ id: m.project.id, title: m.project.title, set: m.project.id,
      canvases: m.canvases.map(c => ({ id: c.id, title: c.title, placements: c.placements })) });
  }
  if (errors.length) return { errors };
  const app = { id, title, storageKey: `canvas-app:${id}`, sets, projects };
  const shell = readFileSync(join(CORE, "projects.html"), "utf8")
    .replace("__TITLE__", () => title.replace(/&/g, "&amp;").replace(/</g, "&lt;"))
    .replace("/*__APP__*/null", () => JSON.stringify(app).replace(/</g, "\\u003c"))
    .replace("/*__STATE__*/", () => stateScript());
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "index.html"), shell);
  return { errors: [], index: join(out, "index.html"), app };
}
