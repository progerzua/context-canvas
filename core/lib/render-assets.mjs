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

const STATE_DIR = join(CORE_DIR, "state");
const STATE_JS = join(STATE_DIR, "dist", "commands.js");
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

function newestMtime(dir, ext, skipDist = true) {
  if (!existsSync(dir)) return 0;
  let max = 0;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (skipDist && ent.name === "dist") continue;
    const p = join(dir, ent.name);
    if (ent.isDirectory()) max = Math.max(max, newestMtime(p, ext, skipDist));
    else if (ent.name.endsWith(ext)) max = Math.max(max, statSync(p).mtimeMs);
  }
  return max;
}

let bundleCache = null;
/**
 * Bundle core/frontend/main.ts directly from TypeScript sources into an IIFE for inline embedding.
 * In-memory (write: false) and mtime-cached, so CLI builds always embed fresh code without stale dist/.
 * The cache key covers everything the bundle reads: the frontend sources and every core/state module, both its
 * sources and the compiled core/state/dist the frontend imports (address.js, links.js, reading.js, …).
 */
export function frontendScript() {
  const mtime = Math.max(newestMtime(FRONTEND_DIR, ".ts"), newestMtime(STATE_DIR, ".ts"), newestMtime(join(STATE_DIR, "dist"), ".js", false));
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
