#!/usr/bin/env node
// The one build entry for every review.
//   node core/build.mjs <review.json | folder with review.json> [--out <dir>] [--check] [--lang en|uk]
//
// --check   validate only (the description, the code at its commit, links, tours, images), write nothing
// --lang  static UI language (default uk), independent of authored content
// --out     where the result goes (default: <review folder>/out)
//
// Writes index.html (the page: self-contained, opens from disk), split.html (two panes), model.json.
import { statSync } from "node:fs";
import { join, resolve, dirname, basename } from "node:path";
import { buildReview, writeOut } from "./lib/build.mjs";
import { tourLinks } from "./lib/render.mjs";

function args(argv) {
  const o = { input: null, out: null, check: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") o.check = true;
    else if (a === "--lang") {
      const lang = argv[++i];
      if (lang !== "en" && lang !== "uk") {
        console.error("Expected --lang en or --lang uk");
        process.exit(2);
      }
      o.lang = lang;
    }
    else if (a === "--out") o.out = argv[++i];
    else if (a === "-h" || a === "--help") o.help = true;
    else if (!o.input) o.input = a;
    else throw new Error(`unexpected argument: ${a}`);
  }
  return o;
}

const o = args(process.argv.slice(2));
if (o.help || !o.input) {
  console.log(`usage: node ${basename(process.argv[1])} <review.json | folder> [--out <dir>] [--check] [--lang en|uk]`);
  process.exit(o.help ? 0 : 2);
}
let input = resolve(o.input);
try { if (statSync(input).isDirectory()) input = join(input, "review.json"); }
catch { console.error(`not found: ${input}`); process.exit(2); }

const r = buildReview(input, { lang: o.lang });
for (const w of r.warnings) console.warn(`warning: ${w}`);
if (r.errors.length) {
  console.error(`${input}: ${r.errors.length} problem${r.errors.length > 1 ? "s" : ""} in the description\n  ` + r.errors.join("\n  "));
  process.exit(1);
}
const m = r.model;
const kinds = m.blocks.reduce((k, b) => ((k[b.kind] = (k[b.kind] || 0) + 1), k), {});
const summary = `review ${m.review.id}: ${m.blocks.length} blocks (${Object.entries(kinds).map(([k, n]) => `${k} ${n}`).join(", ")}), ` +
  `${m.links.length} links, ${Object.values(m.sources).filter(s => s.headSha).map(s => `${s.name} ${s.headSha.slice(0, 7)}`).join(", ") || "no git"}, tours: ${m.tours.map(t => `${t.id} ${t.steps.length}`).join(", ") || "none"}`;
if (o.check) { console.log(`ok · ${summary}`); process.exit(0); }
const index = writeOut(r, resolve(o.out ?? join(dirname(input), "out")));
const links = tourLinks(r.data);
console.log(`${summary}\n→ ${index}${links.length ? `\n  tour links: ${links.length}, e.g. ${links[0].href}` : ""}`);
