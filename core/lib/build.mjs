// The whole build as one function, for the CLI (core/build.mjs) and for checks that build variants
// of a description in memory: load → resolve code → page data → index.html and split.html.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadReview } from "./describe.mjs";
import { resolveModel } from "./source.mjs";
import { pageData, renderPage, renderSplit } from "./render.mjs";

const CORE = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * @param {string|object} input  path to review.json, or a description object
 * @param {{ baseDir?: string }} opts  where relative paths resolve when input is an object
 * @returns {{ model, data, index, split, errors: string[], warnings: string[] }}
 */
export function buildReview(input, opts = {}) {
  const { model, errors: e1, warnings } = loadReview(input, opts);
  if (e1.length) return { model, errors: e1, warnings };
  const e2 = resolveModel(model).errors;
  if (e2.length) return { model, errors: e2, warnings };
  const page = pageData(model);
  warnings.push(...page.warnings);
  if (page.errors.length) return { model, errors: page.errors, warnings };
  return {
    model, data: page.data, errors: [], warnings,
    index: renderPage(readFileSync(join(CORE, "template.html"), "utf8"), page.data),
    split: renderSplit(readFileSync(join(CORE, "split.html"), "utf8"), page.data),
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
