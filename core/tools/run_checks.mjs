#!/usr/bin/env node
// Build reviews and run every browser check on each, several reviews at once.
//   node core/tools/run_checks.mjs <review folder>...        (CANVAS_JOBS=3 by default; 1 = one at a time)
//
// Runs do not affect each other: each check starts its own Chrome with a fresh profile (its own storage) on a
// free port; each review builds into its own out/ folder; cdp_layout builds its variants into a folder of its
// own run. A review's checks run one after another; the output of each review is collected and printed whole,
// in the order the reviews were given. Tours are not run in a browser.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const reviews = process.argv.slice(2);
if (!reviews.length) { console.log("usage: run_checks.mjs <review folder>..."); process.exit(2); }
// CANVAS_JOBS must be a positive integer: "oops" would become NaN, start no workers, and report success.
const jobsRaw = process.env.CANVAS_JOBS ?? "3";
if (!/^[1-9]\d*$/.test(jobsRaw.trim())) { console.error(`CANVAS_JOBS must be a positive integer, got ${JSON.stringify(jobsRaw)}`); process.exit(2); }
const JOBS = +jobsRaw.trim();
const LIMIT = 240_000;                                   // a stuck browser must not hang the run
const env = { ...process.env, CANVAS_TEST_DIR: process.env.CANVAS_TEST_DIR || mkdtempSync(join(tmpdir(), "canvas-test.")) };

function run(cmd, args) {
  return new Promise(res => {
    const p = spawn(cmd, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", timedOut = false;
    p.stdout.on("data", d => (out += d)); p.stderr.on("data", d => (out += d));
    const t = setTimeout(() => { timedOut = true; p.kill("SIGKILL"); }, LIMIT);
    p.on("close", code => { clearTimeout(t); res({ code: timedOut ? 124 : code, out: out + (timedOut ? `\nERROR timed out after ${LIMIT / 1000} s` : "") }); });
  });
}

async function review(r) {
  const lines = [`=== ${r}`], t0 = Date.now();
  const b = await run("node", [join(HERE, "..", "build.mjs"), r]);
  if (b.code !== 0) return { ok: false, text: [...lines, b.out.trimEnd()].join("\n") };
  lines.push(...b.out.trimEnd().split("\n"));
  let ok = true;
  const out = join(resolve(r), "out");
  for (const [tool, arg] of [["cdp_page.mjs", join(out, "index.html")], ["cdp_arrow.mjs", join(out, "index.html")], ["cdp_split.mjs", join(out, "split.html")], ["cdp_layout.mjs", r]]) {
    const res = await run("node", [join(HERE, tool), arg]);
    const pass = (res.out.match(/^PASS/gm) || []).length, total = (res.out.match(/^(PASS|FAIL|ERROR)/gm) || []).length;
    lines.push(`  ${tool.replace(".mjs", "")}: ${pass}/${total}`);
    for (const l of res.out.split("\n")) if (/^(FAIL|ERROR)/.test(l)) lines.push("    " + l);
    if (res.code !== 0 || pass !== total || !total) ok = false;
  }
  lines.push(`  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  return { ok, text: lines.join("\n") };
}

// A small pool: at most JOBS reviews at once; print each review whole, in the given order.
const results = new Array(reviews.length);
let next = 0, printed = 0;
const flush = () => { while (printed < results.length && results[printed]) console.log(results[printed++].text); };
const t0 = Date.now();
await Promise.all(Array.from({ length: Math.min(JOBS, reviews.length) }, async () => {
  while (next < reviews.length) { const i = next++; results[i] = await review(reviews[i]); flush(); }
}));
console.log(`tours in the browser: not run · ${reviews.length} reviews, ${JOBS} at once, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
// Success only with a result for every review given: holes in the array would pass Array.every unnoticed.
const done = reviews.map((_, i) => results[i]).filter(Boolean);
if (done.length !== reviews.length) console.error(`only ${done.length} of ${reviews.length} reviews were checked`);
process.exitCode = done.length === reviews.length && done.every(r => r.ok) ? 0 : 1;
