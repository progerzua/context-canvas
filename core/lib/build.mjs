// The whole build as one function, for the CLI (core/build.mjs) and for checks that build variants
// of a description in memory: load → resolve code → page data → index.html and split.html.
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { reviewTemplate, splitTemplate } from "./render-assets.mjs";
import { loadReview } from "./describe.mjs";
import { resolveModel } from "./source.mjs";
import { pageData, renderPage, renderSplit } from "./render.mjs";

// Mark only the static shell, before inserting any user-supplied data.
function localized(template, lang) {
  return lang === "en" ? template.replace('<html lang="uk">', '<html lang="en" data-static-review>') : template;
}

/**
 * @param {string|object} input  path to review.json, or a description object
 * @param {{ baseDir?: string, lang?: "uk" | "en" }} opts  where relative paths resolve when input is an object
 * @returns {{ model, data, index, split, errors: string[], warnings: string[] }}
 */
export function buildReview(input, opts = {}) {
  if (opts.lang !== undefined && !["en", "uk"].includes(opts.lang)) throw new RangeError("Expected --lang en or --lang uk");
  const { model, errors: e1, warnings } = loadReview(input, opts);
  if (e1.length) return { model, errors: e1, warnings };
  const e2 = resolveModel(model).errors;
  if (e2.length) return { model, errors: e2, warnings };
  const page = pageData(model, opts);
  warnings.push(...page.warnings);
  if (page.errors.length) return { model, errors: page.errors, warnings };
  return {
    model, data: page.data, errors: [], warnings,
    index: renderPage(localized(reviewTemplate(), opts.lang), page.data),
    split: renderSplit(localized(splitTemplate(), opts.lang), page.data),
  };
}

/** Write index.html, split.html and model.json into `out`. */
export function writeOut(result, out) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "model.json"), JSON.stringify(result.model, null, 2) + "\n");
  writeFileSync(join(out, "index.html"), result.index);
  writeFileSync(join(out, "split.html"), result.split);
  return join(out, "index.html");
}
