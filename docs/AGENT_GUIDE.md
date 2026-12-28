# Agent guide

Run commands from the canvas-lib repository root with Node 20+ and the dependencies in the [setup guide](../README.md#setup). Use the project folder supplied for your task. A Project owns blocks and links. A Collection selects blocks and stores their placements. Its ID is the canvas ID used in CLI commands.

## Choose the right workflow

| Goal | Where to work |
|---|---|
| Define Git sources, code ranges, comments, or structured links | Prepare a separate description **before** starting a server on that folder. |
| Inspect or change a running Project | Use the CLI. All writes go through the server queue, even when no browser is open. |
| Add an independent HTML artifact to a running Project | Prepare it outside the projects folder and use `import`. Links inside this sandboxed page do not create review relations. |

**Current limit.** The live queue cannot add Git sources, code blocks or comments with structured links. If a task requires these in an existing live Project, report the gap. Do not edit live `project.json`, `canvases/` or `blocks/`, force an import conflict or restart someone else's server.

**Diff blocks are static only.** A change between two commits goes into a standalone review (`canvas-review/1.1`, [Diff blocks](FORMAT.md#diff-canvas-review11)). A Project refuses a review with Diff blocks before writing anything. So do the local Workspace and the projects start page (`core/projects.mjs`), which read Projects. Build that review on its own and share its `index.html`. The offline workspace start page (`core/workspace.mjs`) only frames each review's own page, so a review with Diff blocks opens there as built.

## Inspect a live Project

Set `ROOT` to the parent folder of the projects. If you own a new server, start `node core/serve.mjs "$ROOT"` in a separate terminal. Otherwise use the existing server. Keep `.server.json` and `.server-token` private. The CLI reads credentials itself.

```bash
ROOT="$HOME/canvas-projects"
node core/cli.mjs list "$ROOT"
```

Check both `projects` and `problems`. Use the returned project ID and a canvas ID from its `canvases`. Replace the example IDs below with those actual values.

```bash
P=guide-probe
C=first
node core/cli.mjs read "$ROOT" "$P" "$C"
node core/cli.mjs pins "$ROOT" "$P" "$C"
```

- `read` returns the revision, membership, reading order, manual coordinates, tours, imported routes and provenance. It does not draw the layout.
- `pins` returns the current revision and pins, including note text. Neither command changes the revision.
- On connection failure, confirm the root and server status. On HTTP 404, check the IDs with `list`. To show a person the workspace, use [the local server instructions](../README.md#local-server-projects-on-disk).

## Write through the queue

For each new write, choose a fresh operation ID and keep it with the original request. The examples below assume an empty test root. Use the returned IDs even if a title suggests a different ID.

```bash
node core/cli.mjs cmd "$ROOT" '{"kind":"project.create","id":"p-1","title":"Guide probe","set":"new"}'
node core/cli.mjs cmd "$ROOT" '{"kind":"canvas.create","id":"c-1","project":"guide-probe","title":"First"}'
```

These commands create an empty Project and a Collection. For an HTML explanation, prepare a dedicated folder with an `index.html` and only the resources intended for import.

```bash
node core/cli.mjs import "$ROOT" "$P" ./material --title "Probe note" --canvas "$C" --op imp-1
node core/cli.mjs read "$ROOT" "$P" "$C"
```

A folder includes resources loaded by CSS or scripts. A single HTML file collects the local files referenced by supported HTML attributes. Inspect `missing` and `skipped` even on exit 0. Verify the returned block ID in the collection. Use `--id` only to replace a known imported artifact deliberately.

### Recover without duplicate writes

- **Lost reply:** retry the same command ID or explicit `--op` with the same input. Without `--op`, a new import gets a new ID.
- **Import succeeded, placement failed:** check both top-level `ok` and `place`. For `unknown-canvas`, find the correct ID and repeat the unchanged import with the same `--op` and corrected `--canvas`. The existing block is reused. If placement reports `already-placed`, verify the actual position with `read`.
- **Stale state:** stop, reread the target and inspect `current`. Preserve human changes. Use a fresh ID for a revised operation. A changed payload with a reused ID can return `id-reused`.
- **Placement and pins:** `move.expect` is the current manual position or `null`. A move preserves reading order. Removing and placing a block again puts it last, retaining the Project block and links. For `pin.note`, use the previous text as `expect`. Consult the [command fields](FORMAT.md) before issuing a reset or bulk clear.

### Tours

Use the [tour file format](FORMAT.md#tours-of-a-collection). One step targets one placed block, optionally a range of lines the block shows. Give each occurrence its own ID and caption, including repeat visits to one block.

```bash
node core/cli.mjs tour "$ROOT" "$P" "$C" ./tour.json
node core/cli.mjs read "$ROOT" "$P" "$C"
```

An identical tour may return `already: true`. Verify the occurrence order, target status and ranges in the read model. Do not play tours in a browser for verification. For `tour.step.add`, set `before` to an occurrence or `null` to append. Edits and removals use `expect` with the full previous step or tour.

## Prepare structured materials offline

Use [FORMAT.md](FORMAT.md) for field definitions. A server Project lives in its own subfolder of a projects root. A standalone review has its own review directory. Validate each with the matching command, using the paths to your descriptions.

```bash
node core/project.mjs ./projects/shop/project.json
node core/build.mjs ./review --check
```

- Record the repository, base and head. Give each code block a path and the ranges needed to verify the claim. Keep namespace prefixes such as `money/C1`. Check the full Git SHA in `provenance` after loading. A short display stamp alone cannot establish the revision.
- Write one comment with an author in `authors` and references to both targets, for example `[[C1:20-22|rounding]]` and `[[C2:17-19|test]]`. Use `refs` for links outside prose. A `[[see:C1]]` chip opens the target without adding an arrow or a backlink.
- In a standalone review, show a change with a Diff block and point at its sides: `[[D1:base:121|removed check]]`, `[[D1:head:121|new action]]`. `D1:121` is refused for a Diff block. Git Diff blocks read the source's base and head; frozen ones carry their hunks and are shown as given.
- Keep explanations close to supporting code and tests. Use `arrange` for static review groups. `node core/tools/look.mjs ./review` uses Chrome to inspect a built review for overlaps. It cannot inspect live placements.
- Once the prepared Project is in place, start the server on its parent folder and check it with `list` and `read`. A Project can open with individual sources unavailable. Report any missing revisions or ranges.

## Hand off to the reviewer

Report Project, Collection, revision, relevant block IDs, paths, full Git SHAs, line ranges, tour occurrences and unresolved questions. Keep operation IDs for retry. Distinguish tests you ran from conclusions drawn by reading code and from hypotheses. Compare against the full Git diff, including deletions, before claiming coverage. The canvas only shows the selected material.
