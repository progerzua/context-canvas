// Development assets. The standalone builder embeds the return values at release time.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const CORE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

export function reviewTemplate() {
  return readFileSync(join(CORE_DIR, "template.html"), "utf8");
}

export function splitTemplate() {
  return readFileSync(join(CORE_DIR, "split.html"), "utf8");
}

const STATE_JS = join(CORE_DIR, "state", "dist", "commands.js");
const STATE_TS = join(CORE_DIR, "state", "commands.ts");
const FRONTEND_DIR = join(CORE_DIR, "frontend");
const FRONTEND_CSS = join(FRONTEND_DIR, "styles.css");
const FRONTEND_ENTRY = join(FRONTEND_DIR, "main.ts");

export function stateScript() {
  if (!existsSync(STATE_JS)) throw new Error(`missing ${STATE_JS}: run npm run build:state`);
  return readFileSync(STATE_JS, "utf8").replace(/^export /gm, "").replace(/<\//g, "<\\/");
}

/** Static canvas stylesheet embedded into every built page so it opens offline with zero network requests. */
export function frontendStyles() {
  return readFileSync(FRONTEND_CSS, "utf8").replace(/<\/(style)/gi, "<\\/$1");
}

function newestTsMtime(dir) {
  let max = 0;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "dist") continue;
    const p = join(dir, ent.name);
    if (ent.isDirectory()) max = Math.max(max, newestTsMtime(p));
    else if (ent.name.endsWith(".ts")) max = Math.max(max, statSync(p).mtimeMs);
  }
  return max;
}

let bundleCache = null;
/**
 * Bundle core/frontend/main.ts directly from TypeScript sources into an IIFE for inline embedding.
 * In-memory (write: false) and mtime-cached, so CLI builds always embed fresh code without stale dist/.
 */
export function frontendScript() {
  const mtime = Math.max(newestTsMtime(FRONTEND_DIR), existsSync(STATE_TS) ? statSync(STATE_TS).mtimeMs : 0);
  if (bundleCache && bundleCache.mtime === mtime) return bundleCache.code;
  const out = buildSync({
    absWorkingDir: dirname(CORE_DIR),
    entryPoints: [FRONTEND_ENTRY],
    bundle: true,
    format: "iife",
    target: "es2022",
    write: false,
  });
  const code = out.outputFiles[0].text.replace(/<\/(script)/gi, "<\\/$1");
  bundleCache = { mtime, code };
  return code;
}
