// The Git input of a Diff block: the change base..head of one pair of paths, read from git at two confirmed SHAs
// (never from a checkout) and parsed with diff (jsdiff) parsePatch. Its result is the same pair shape a frozen block
// gives, so both go through one normalizer (core/state/diff.ts normalizeDiff). Nothing of the npm package's own types
// leaves this file.
import { execFileSync } from "node:child_process";
import { parsePatch } from "diff";

/**
 * git diff, made independent of the user's configuration: no color, no external diff or textconv, fixed prefixes,
 * paths as UTF-8, renames found, and the algorithm, heuristic, hunk merging and relative paths pinned so that the
 * hunks are the same on every machine. The arguments go to git as they are; no shell is involved, and a path is
 * always the path itself, never a pattern (item[1].py is not item1.py).
 */
export const DIFF_ARGS = [
  "--literal-pathspecs", "-c", "core.quotepath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv",
  "--src-prefix=a/", "--dst-prefix=b/", "-M", "--diff-algorithm=myers", "--indent-heuristic", "--inter-hunk-context=0", "--no-relative",
];

// The type of the object at sha:path ("blob" for a file, "tree" for a folder, "commit" for a submodule), or null
// when there is none.
const typeAt = (git, sha, path) => {
  try { return git("cat-file", "-t", `${sha}:${path}`).trim(); } catch { return null; }
};
const exists = (git, sha, path) => typeAt(git, sha, path) !== null;
const WHAT = { tree: "a folder", commit: "a submodule" };
const short = sha => sha.slice(0, 7);

/**
 * Read one pair. repo: the repository; baseSha, headSha: full SHAs already confirmed; paths: { base, head } (the same
 * path twice, or a rename); context: lines of context. Returns { pair } for normalizeDiff, or { error } in plain words.
 */
export function readGitDiff({ repo, baseSha, headSha, paths, context }) {
  const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 256 << 20, stdio: ["ignore", "pipe", "pipe"] });
  const rename = paths.base !== paths.head;
  // Each side is one file or nothing: a folder would bring the files inside it under its own name.
  for (const [path, sha, side] of [[paths.base, baseSha, "base"], [paths.head, headSha, "head"]]) {
    const type = typeAt(git, sha, path);
    if (type && type !== "blob") return { error: `"${path}" is ${WHAT[type] ?? `a git ${type}`} at ${side} (${short(sha)}), not a file: a diff shows one file` };
  }
  const atBase = exists(git, baseSha, paths.base), atHead = exists(git, headSha, paths.head);
  if (rename && !atBase) return { error: `"${paths.base}" does not exist at base (${short(baseSha)}), so it cannot be renamed to "${paths.head}"` };
  if (rename && !atHead) return { error: `"${paths.head}" does not exist at head (${short(headSha)}), so "${paths.base}" cannot be renamed to it` };
  if (!atBase && !atHead) return { error: `"${paths.head}" exists neither at base (${short(baseSha)}) nor at head (${short(headSha)})` };

  const between = `between base (${short(baseSha)}) and head (${short(headSha)})`;
  const asked = rename ? `"${paths.base}" → "${paths.head}"` : `"${paths.head}"`;
  // A rename names a file that left and a file that arrived. If the old path is still at head or the new one was
  // already at base, they are two files, and a change of one of them is never shown as the other.
  if (rename) {
    const stays = exists(git, headSha, paths.base), was = exists(git, baseSha, paths.head);
    if (stays || was) return { error: `${asked} is not a rename ${between}: ${[stays && `"${paths.base}" is still there at head`, was && `"${paths.head}" was already there at base`].filter(Boolean).join(", and ")}` };
  }

  // What git itself reports for these paths, read before any hunk: the pair shown must be exactly the pair asked for.
  const pathspec = rename ? [paths.base, paths.head] : [paths.base];
  const listed = git(...DIFF_ARGS, "--name-status", "-z", baseSha, headSha, "--", ...pathspec).split("\0");
  const changes = [];
  for (let i = 0; i < listed.length && listed[i]; ) {
    const status = listed[i++];
    changes.push(/^[RC]/.test(status) ? { status, from: listed[i++], to: listed[i++] } : { status, from: listed[i], to: listed[i++] });
  }
  if (!changes.length) return { error: `${asked} has no change ${between}: there is nothing to show` };
  const reported = () => changes.map(c => c.from === c.to ? `${c.status} "${c.from}"` : `${c.status} "${c.from}" → "${c.to}"`).join(", ");
  const one = c => c.from === paths.base && c.to === paths.head;

  const run = (...range) => git(...DIFF_ARGS, `-U${context}`, ...range);
  let files;
  if (!rename && changes.length === 1 && /^[MADT]/.test(changes[0].status) && one(changes[0])) {
    files = parsePatch(run(baseSha, headSha, "--", paths.base));
  } else if (rename && changes.length === 1 && changes[0].status[0] === "R" && one(changes[0])) {
    files = parsePatch(run(baseSha, headSha, "--", paths.base, paths.head));
  } else if (rename && changes.length === 2 && changes.some(c => c.status === "D" && c.from === paths.base) && changes.some(c => c.status === "A" && c.from === paths.head)) {
    // A rename git does not pair (too little left in common) comes as a deletion and an addition: compare the two blobs.
    files = parsePatch(run(`${baseSha}:${paths.base}`, `${headSha}:${paths.head}`));
  } else {
    return { error: `git does not report ${asked} as one ${rename ? "renamed pair" : "file"} ${between}; it reports ${reported()}` };
  }
  if (files.length !== 1) return { error: `git gave ${files.length} files for ${asked}; a diff shows one pair` };
  const f = files[0];
  // The same check on the patch itself: a side is the path asked for, or absent (a new or a deleted file).
  if (![`a/${paths.base}`, "/dev/null"].includes(f.oldFileName) || ![`b/${paths.head}`, "/dev/null"].includes(f.newFileName)) {
    return { error: `git's patch for ${asked} names "${f.oldFileName}" and "${f.newFileName}", not the pair asked for` };
  }
  if (f.isBinary) return { error: `"${paths.head}" is a binary file: a diff shows lines of text` };

  let baseEof = false, headEof = false;
  const hunks = f.hunks.map(h => {
    // parsePatch adds 1 to the start of a side with no lines; take it back once, to Git's numbering.
    const baseStart = h.oldLines === 0 ? h.oldStart - 1 : h.oldStart;
    const headStart = h.newLines === 0 ? h.newStart - 1 : h.newStart;
    let nb = baseStart, nh = headStart, last = null;
    const rows = [];
    for (const line of h.lines) {
      const mark = line[0], text = line.slice(1);
      if (mark === "\\") {                        // "\ No newline at end of file": the line before it ends the side
        if (last === "-" || last === " ") baseEof = true;
        if (last === "+" || last === " ") headEof = true;
        continue;
      }
      if (mark === " ") rows.push({ base: nb++, head: nh++, text });
      else if (mark === "-") rows.push({ base: nb++, head: null, text });
      else if (mark === "+") rows.push({ base: null, head: nh++, text });
      else return null;
      last = mark;
    }
    return { baseStart, baseLines: h.oldLines, headStart, headLines: h.newLines, rows };
  });
  if (hunks.includes(null)) return { error: `git diff of "${paths.head}" has a line this reader does not know` };

  const side = (path, sha, mode, eof) => ({ path, sha, ...(mode ? { mode } : {}), ...(eof ? { noNewlineAtEnd: true } : {}) });
  return {
    pair: {
      origin: "git",
      base: f.oldFileName === "/dev/null" ? null : side(paths.base, baseSha, f.oldMode, baseEof),
      head: f.newFileName === "/dev/null" ? null : side(paths.head, headSha, f.newMode, headEof),
      hunks,
    },
  };
}
