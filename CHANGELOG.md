# Release notes

## 0.1.0-beta.4 · Changes with both sides

- **Diff blocks** (`canvas-review/1.1`): one pair of files shown unified, with base and head line numbers, removed and added lines, a legend and visible gaps. Read from Git (`path`, or `paths` for a rename, with `context` and `select`) or given as frozen hunks, which are marked as supplied. Both inputs give the same model; added, deleted and renamed files, mode-only changes, a missing final newline and CRLF are kept. Binary files and pairs without a textual change are refused.
- **Addresses with a side:** `D1:base:121` and `D1:head:121` are two targets for links, tours, arrows and Split; `D1:121` is refused for a Diff block. Edge ids and addresses of code and text are unchanged.
- **Format 1.1:** a minor extension of `canvas-review/1`, which keeps working unchanged. A Diff block or a side in a `/1` description is refused with a hint to write 1.1; an unknown version names the versions this renderer reads. A new self-contained `canvas-review-1.1.schema.json`; descriptions are checked by the schema of their `format`.
- **Syntax highlighting** of the full Prism 1.30 catalog at build time; the page receives only checked token data. Unknown languages, lines over 4096 characters and highlighter failures stay plain text.
  - **Language:** a code or Diff block without `lang` takes it from its path; `"lang": "text"` keeps it plain; a Text block stays plain unless a language is asked for.
  - **Diff rows:** each side of a hunk is highlighted on its own, and a context row shows how head reads it.
  - **Focus:** an arrow's focus on a Diff row is an author bar and a tint on the line numbers, so the green or red of the change stays visible.
  - **Size, the price of the full catalog:**
    - the prebuilt `canvas-build.mjs` grows from 444,759 to 1,370,484 bytes;
    - a page carries its token data: the English Agent Hub example grows from 392,162 to 437,826 bytes (+11.6 %).
- **Reading lock:** static reviews open in Pan with blocks locked; a lock button next to the modes unlocks dragging by the header. The Workspace is unchanged, including canvases opened inside the offline start pages of `workspace.mjs` and `projects.mjs`.
- **Copy** on a static review page keeps empty lines and gives one newline per CRLF line, without numbers or marks. Copying in the Workspace is unchanged.
- The renderer ZIP now holds both schemas and the full licenses of the bundled jsdiff (BSD-3-Clause) and Prism (MIT).
- Limits: no side-by-side view; Diff blocks are not supported in a Project, the local Workspace or the projects start page (a Project refuses them before writing; the offline workspace start page frames the review's own page, so its Diff blocks show as built); a hunk that starts inside a multi-line comment or string is highlighted without the state above it.

## 0.1.0-beta.3 · Integration preview

- Split keeps the zoom and center on the left and fits the entire map on the right.
- Standalone Node renderer and a local JSON Schema for review authors.
- English static controls via `--lang en`, Ukrainian by default.
- In-memory Split for sandboxed HTTP reports, selectable external URLs and a manual pin-copy fallback.

## 0.1.0-beta.2 · Trackpad navigation

- Pan with two fingers in Trackpad mode. Pinch or Ctrl-scroll to zoom. Mouse mode keeps wheel zoom. Auto estimates the device and you can override it. The browser remembers your choice when storage is available.
- Start a review with a copyable agent prompt. The roadmap now groups features by status, and technical demos have moved to the development guide.
- Rebuild older standalone reviews to get the new controls, or download the updated Agent Hub HTML from the release.

## 0.1.0-beta.1 · preview

- English walkthrough of [Agent Hub PR #1](https://github.com/Valenookua/agent-hub/pull/1) with two tours and an experimental Workspace project.
- Static Canvas with Git excerpts, linked explanations, embedded local images, guided tours and split viewing.
- Experimental local Workspace with collections, tiled reading, block navigation, backlinks and CLI updates.
- Known limits include head-only code excerpts, a small Markdown subset and no live creation of Git sources or structured comments.
