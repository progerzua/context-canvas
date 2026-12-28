// Read code for the model's code blocks, from git (at the reviewed commit) or from a plain folder,
// and check that every link, tour step and caption resolves. Errors carry their place in the description.
//
// Git is read with `git show <sha>:<path>`, never from a checkout, so the working tree of the
// repository can be on any branch or dirty: the page always shows the commit the description names.
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { LINE_KINDS } from "./describe.mjs";
import { formatWritten, asReference } from "../state/dist/address.js";
import { normalizeDiff, rowsOfLines, rowsOfDiff, indexRows, resolveRange, shownRuns } from "../state/dist/diff.js";
import { readGitDiff } from "./diff-git.mjs";

export const MAX_CAPTION_SENTENCES = 3;

function gitIn(repo) {
  return (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
}
const firstLine = e => String(e.stderr || e.message).trim().split("\n")[0];

/** Lines of `text` as an array, without the empty string after a final newline. */
function splitLines(text) {
  const l = text.split("\n");
  if (l.length && l[l.length - 1] === "") l.pop();
  return l;
}

/**
 * Resolve every code block of the model in place: add `segments` with line numbers, text and
 * "added" marks, and resolve each git source to full SHAs. Then check links, tours and captions.
 * @param {{ partial?: boolean }} [opts]  partial: a source that cannot be opened is not an error.
 *   Its line blocks get `unresolved: { reason, message }` and no `segments`. A file missing at a
 *   commit that did resolve, or a range past the end of that file, marks that one block the same
 *   way (`unavailable-address` or `incomplete-range`) and leaves the rest of the model. The default
 *   is strict, which the static build uses: every one of these is an error and no block is marked unresolved.
 * @returns {{ errors: string[] }}
 */
export function resolveModel(model, opts = {}) {
  const partial = opts.partial === true;
  const errors = [];
  const err = (where, msg) => errors.push(`${where}: ${msg}`);
  // First failure of a source, in the same words the strict path would report. Later failures of
  // that source (a bad base after a bad head) stay in the strict error list and are not repeated here.
  const sourceFail = new Map();
  const failSource = (name, where, msg) => {
    if (!partial) { err(where, msg); return; }
    if (!sourceFail.has(name)) sourceFail.set(name, `${where}: ${msg}`);
  };

  // ── sources: resolve base and head to full SHAs once ──
  const ready = {};
  for (const s of Object.values(model.sources)) {
    const at = `sources.${s.name}`;
    if (s.type === "dir") {
      if (!existsSync(s.dir)) failSource(s.name, at, `folder not found: ${s.dir}`);
      else ready[s.name] = { read: p => readFileSync(join(s.dir, p), "utf8"), added: () => new Set() };
      continue;
    }
    if (!s.repo || !existsSync(s.repo)) { failSource(s.name, at, `repository not found: ${s.repo}`); continue; }
    const git = gitIn(s.repo);
    let missedBase = null, noGit = null;
    const rev = (r, field) => {
      try { return git("rev-parse", "--verify", "--quiet", `${r}^{commit}`).trim(); }
      catch (e) {
        // git did not run at all (not on PATH, not executable): no ref was looked up, so none is reported missing.
        if (e.status === null || e.status === undefined) { noGit = e.code || firstLine(e); return null; }
        const msg = `"${r}" is not a commit in ${s.repo}`;
        // A deleted base after a merge still leaves the head readable. Strict mode reports it.
        if (field === "base") { missedBase = `${at}.base: ${msg}`; if (!partial) failSource(s.name, `${at}.base`, msg); return null; }
        failSource(s.name, `${at}.${field}`, msg);
        return null;
      }
    };
    const head = rev(s.head, "head");
    if (noGit) { failSource(s.name, at, `git could not be started (${noGit}): a git source needs git on PATH`); continue; }
    const base = s.base ? rev(s.base, "base") : null;
    if (!head || (s.base && !base && !partial)) continue;
    s.headSha = head; s.baseSha = base;
    if (missedBase) s.baseNote = missedBase;
    const diffCache = new Map();
    ready[s.name] = {
      // One file: git show of a folder prints its listing, which is never shown as the file's text.
      read: p => {
        let type = null;
        try { type = git("cat-file", "-t", `${head}:${p}`).trim(); } catch {}
        if (type && type !== "blob") throw Object.assign(new Error(`not a file`), { notFile: type === "tree" ? "a folder" : type === "commit" ? "a submodule" : `a git ${type}` });
        return git("show", `${head}:${p}`);
      },
      // Lines of the head version that the change base..head added (or rewrote).
      added: p => {
        if (!base) return new Set();
        if (diffCache.has(p)) return diffCache.get(p);
        const set = new Set();
        // The path itself, never a pattern: item[1].py must not take the added lines of item1.py.
        for (const m of git("--literal-pathspecs", "diff", "-U0", "--no-color", `${base}..${head}`, "--", p).matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
          const start = +m[1], count = m[2] === undefined ? 1 : +m[2];
          for (let i = 0; i < count; i++) set.add(start + i);
        }
        diffCache.set(p, set);
        return set;
      },
    };
  }

  // ── code blocks ──
  for (const b of model.blocks) {
    if (!LINE_KINDS.has(b.kind) || b.segments) continue;   // inline segments or content: nothing to read, and not unresolved
    const failure = sourceFail.get(b.source);
    if (failure) { b.unresolved = { reason: "unavailable-address", message: failure }; continue; }
    const src = ready[b.source];
    if (!src) continue;                                  // the source itself failed, already reported
    let text;
    try { text = src.read(b.path); }
    catch (e) {
      const s = model.sources[b.source];
      const msg = e.notFile ? `"${b.path}" is ${e.notFile} at ${s.head} (${(s.headSha || "").slice(0, 7)}), not a file: a code block shows one file`
        : e.code === "EISDIR" ? `"${b.path}" is a folder in ${s.dir}, not a file: a code block shows one file`
        : s.type === "git" ? `"${b.path}" does not exist at ${s.head} (${(s.headSha || "").slice(0, 7)}): ${firstLine(e)}` : `"${b.path}" not found in ${s.dir}`;
      if (partial) b.unresolved = { reason: "unavailable-address", message: `${b.at}: ${msg}` };
      else err(b.at, msg);
      continue;
    }
    const lines = splitLines(text), added = src.added(b.path);
    const ranges = b.ranges === "all" ? [{ from: 1, to: Math.max(1, lines.length) }] : b.ranges;
    // What the block shows, for its origin: the whole file, or the ranges.
    if (b.origin) b.origin.lines = b.ranges === "all" ? "all" : b.ranges.map(r => [r.from, r.to]);
    b.segments = [];
    // The first range that does not fit. In partial the whole block is unresolved, not a prefix of it.
    let past = null;
    ranges.forEach((r, k) => {
      if (r.to > lines.length) {
        const msg = `${r.from}–${r.to} is past the end of ${b.path}, which has ${lines.length} lines at this commit`;
        if (partial) { if (!past) past = { reason: "incomplete-range", message: `${b.at}.lines[${k}]: ${msg}` }; return; }
        return err(`${b.at}.lines[${k}]`, msg);
      }
      if (past) return;
      b.segments.push({
        start: r.from, ...(r.label ? { label: r.label } : {}),
        lines: lines.slice(r.from - 1, r.to).map((t, i) => ({ n: r.from + i, text: t, added: added.has(r.from + i) })),
      });
    });
    if (past) { delete b.segments; b.unresolved = past; continue; }
    if (b.origin && b.origin.type === "git") { b.origin.sha = model.sources[b.source].headSha; b.origin.baseSha = model.sources[b.source].baseSha; }  // confirmed by git
  }
  // ── diff blocks from git: the change base..head of their pair, at the SHAs resolved above ──
  for (const b of model.blocks) {
    if (b.kind !== "diff" || !b.gitDiff || b.diff) continue;
    const failure = sourceFail.get(b.source);
    if (failure) { b.unresolved = { reason: "unavailable-address", message: failure }; continue; }
    const s = model.sources[b.source];
    if (!s || !s.headSha || !s.baseSha) continue;          // the source itself failed, already reported
    let r;
    try { r = readGitDiff({ repo: s.repo, baseSha: s.baseSha, headSha: s.headSha, paths: b.gitDiff.paths, context: b.gitDiff.context }); }
    catch (e) { r = { error: `git diff failed: ${firstLine(e)}` }; }
    const problems = r.error ? [{ where: "", message: r.error }] : normalizeDiff(r.pair, b.gitDiff.select).problems;
    if (problems.length) {
      if (partial) b.unresolved = { reason: "unavailable-address", message: `${b.at}: ${problems[0].message}` };
      else for (const p of problems) err(p.where ? `${b.at}.${p.where}` : b.at, p.message);
      continue;
    }
    b.diff = normalizeDiff(r.pair, b.gitDiff.select).model;
    b.origin.sha = s.headSha; b.origin.baseSha = s.baseSha;   // confirmed by git
  }

  if (errors.length) return { errors };                  // lines are unknown, so link checks would only echo these

  // ── links and tours: the lines they name must be shown in the target block ──
  const byId = Object.fromEntries(model.blocks.map(b => [b.id, b]));
  // Every line of the range must be shown on its side, not only its ends: C1:1-5 over segments 1–1 and 5–5 is an
  // error. One resolver (core/state/diff.ts) answers for Code, Text and Diff, from the rows each block shows.
  const rowsOf = Object.fromEntries(model.blocks.flatMap(b =>
    LINE_KINDS.has(b.kind) && b.segments ? [[b.id, { rows: rowsOfLines(b.segments), model: "lines" }]]
      : b.kind === "diff" && b.diff ? [[b.id, { rows: rowsOfDiff(b.diff), model: "sides" }]] : []));
  const indexes = Object.fromEntries(Object.entries(rowsOf).map(([id, v]) => [id, indexRows(id, v.model, v.rows)]));
  const runs = ns => {                                    // [3,4,5,9] -> "3–5, 9"
    const out = [];
    for (const n of ns) { const r = out.at(-1); if (r && n === r[1] + 1) r[1] = n; else out.push([n, n]); }
    return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ");
  };
  const lineErr = (via, r) => {
    const t = byId[r.block];
    if (r.a === undefined || !t || t.unresolved || !indexes[r.block]) return;
    const res = resolveRange(asReference(r), indexes[r.block]);
    if (res.ok || res.reason !== "missing") return;        // a range ending before it starts, or a missing side: reported by describe
    const miss = res.missing;
    const have = t.kind === "diff" ? `${r.side} ${shownRuns(rowsOf[r.block].rows, r.side) || "no lines"}` : t.segments.map(s => `${s.start}–${s.lines.at(-1)?.n ?? s.start}`).join(", ");
    err(via, `${formatWritten(r)} — ${miss.length > 1 ? `lines ${runs(miss)} are` : `line ${miss[0]} is`} not shown in ${r.block} (it shows ${have})`);
  };
  for (const l of model.links) lineErr(l.via, l);
  if (model.arrange) for (const n of model.arrange.near) lineErr(n.via, n);
  for (const t of model.tours) t.steps.forEach((s, k) => {
    for (const f of s.focus) lineErr(f.via, f);
    const n = sentences(s.caption);
    if (n > MAX_CAPTION_SENTENCES) err(`${t.at}.steps[${k}].caption`, `has ${n} sentences; a step caption is at most ${MAX_CAPTION_SENTENCES}`);
  });
  return { errors };
}

/** Sentences in a caption, counted the way the prototype did. */
export function sentences(text) {
  return text.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;
}
