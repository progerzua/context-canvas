# Context Canvas

**Shared Context for Humans and AI**

A project collects more than source files. Keep the experiment, the explanation, the review question and the exact lines behind a decision together. Follow the links when you want to check a claim, then come back to where you were reading.

[**Live Demo**](https://progerzua.github.io/context-canvas/) · [Quick start](#quick-start) · [Roadmap](#roadmap) · [Start with your AI agent](#start-with-your-ai-agent)

## Start with your AI agent

Copy this prompt into Codex, Claude Code or another coding agent in your project. Replace the first line with your pull request URL or the base and head revisions.

```text
Review <PR URL or base and head commits> using Context Canvas.
Read https://github.com/progerzua/context-canvas/blob/main/docs/STATIC_REVIEW_GUIDE.md
Use a separate local copy of https://github.com/progerzua/context-canvas
and follow its Quick start. Keep my checkout unchanged.
Explain the key change with a diagram. Connect each finding to exact
source lines and relevant tests. Distinguish what you ran from what you
inferred. Add a short guided tour and check the full diff for omissions.
Validate and build one offline HTML file. Tell me where to open it,
what you verified and what remains uncertain. Do not publish it.
```

For a standalone review the agent writes [review.json](docs/FORMAT.md) and runs the [static builder](docs/STATIC_REVIEW_GUIDE.md). For a running Workspace, use the [agent CLI guide](docs/AGENT_GUIDE.md).

## Explore [Agent Hub](https://github.com/Valenookua/agent-hub) by Valentyn Vaityshyn

Can a job start after the CLI says it was cancelled? This English walkthrough of [Agent Hub PR #1](https://github.com/Valenookua/agent-hub/pull/1) follows the job from the CLI to the scheduler. It preserves the code reviewed at `2893dfa`. Findings describe that historical revision.

![Agent Hub job delegation, linked explanations and source excerpts](docs/media/canvas-overview.png)

### Follow the evidence

When does the scheduler commit to a model? Follow the review comment to the write on lines 450–455 of `server.py`. Split the canvas to keep the explanation in sight while you read.

![Following a link to the highlighted source lines](docs/media/canvas-navigation.gif)

### Take a Code Tour

**How Agent Hub works** traces the queue, routing and fallback in eight steps. The second tour, **Four review findings**, connects questions to evidence in seven steps. The clip shows the first four steps of the overview. Use the arrow keys in the interactive review to continue or revisit a step.

![A guided tour moving between Agent Hub diagrams and code](docs/media/code-tour.gif)

| Choose | What you get |
| --- | --- |
| **Static Canvas · Beta** | Build a self-contained HTML review with code, diagrams, comments, arrows, guided tours and two spatial views. Your reader only needs a browser. |
| **Local Workspace · Experimental** | Run a local server. Organize materials into projects and collections. Read a tour as an article, inspect a block beside it, follow backlinks and receive updates from the CLI. Interfaces and storage may change. |

The Agent Hub review is in English. Interface controls are currently in Ukrainian. This preview uses the internal package name `canvas-lib`. There is no npm publishing step.

## Quick start

Use Node.js 22, npm, Git and Bash. Run from the repository root on macOS or Linux.

```sh
npm ci
node core/build.mjs examples/agent-hub
```

Open **`examples/agent-hub/out/index.html`** directly. Share just this file, even if you rename it. The page includes 18 blocks, 19 links, three SVG diagrams and both tours. Append `#tour=overview&step=1` to open the first step. No Agent Hub checkout is needed. See [example sources and attribution](examples/agent-hub/README.md).

To try the same material in the experimental Workspace, run the following commands in two terminals from the repository root.

```sh
node core/serve.mjs examples/agent-hub-workspace
# Second terminal
node core/cli.mjs open examples/agent-hub-workspace agent-hub review
```

After sign-in open `/workspace` on the same host and port. Select Agent Hub → PR #1. Choose **Послідовне** for sequential reading. The server persists edits locally. For a small synthetic example and the test suite, run `npm run fixture` once, then `node core/build.mjs examples/demo-a`.

**Share deliberately.** Build only trusted descriptions and HTML. A standalone page embeds source excerpts and annotations. Check the entire file before sharing. Keep server credentials, private projects and generated model files out of public folders.

## Mouse and trackpad

Choose **Auto**, **Trackpad** or **Mouse** next to the zoom percentage, or at the bottom right of a Workspace map. The browser remembers your choice when local storage is available.

- **Auto** estimates the device from the first event of each scroll gesture. Choose a manual mode if your device behaves differently.
- **Trackpad** pans with two fingers. Pinch or hold Ctrl while scrolling to zoom at the pointer.
- **Mouse** zooms with the wheel. Drag the background to pan.

Rebuild older standalone HTML files to get the new controls.

## Roadmap

Our unit of work is a project. We want a person or agent to return months later and reconstruct a decision from its explanations, experiments and source evidence.

| Status | Feature | Description |
| --- | --- | --- |
| ✅ Available | One-file reviews | Send a single offline HTML file so anyone can inspect a review without installing tools or cloning the repository. |
| ✅ Available | Code and evidence | Link diagrams, comments and test results to exact lines so readers can check a claim at its source. |
| ✅ Available | Code Tours | Guide a reader through a change in the order that explains it best. |
| ✅ Available | Static Split | Keep the big picture in one pane while inspecting a detail in the other. |
| 🧪 Experimental | Project workspaces | Organize multiple investigations as collections in one project and resume each where you left off. |
| 🧪 Experimental | Tiled views | Read an article, explore a map and open the referenced block side by side without losing your place. |
| ✅ Available | Static backlinks | Follow a line marker or either end of an arrow back to the question that references the code. |
| ✅ Available | Git change highlighting | Identify added and rewritten head lines in selected code ranges when both base and head are provided. Deleted lines require a separate base excerpt. |
| 🧪 Experimental | Workspace link lists | Expand incoming and outgoing links in Sequential and Block views to explore related evidence without returning to the map. |
| 🧪 Experimental | Agent CLI | Let an agent import HTML, arrange blocks, leave pins and create tours while you read. |
| 📋 Planned | Live Authoring API | Let agents add Git excerpts and linked explanations to a running project as they investigate. |
| 📋 Planned | Source snapshots | Preserve a local copy of the reviewed file and its origin so evidence survives a rebase or a missing checkout. |
| 📋 Planned | Versioned edits and batches | Preview a set of changes, catch conflicting edits and recover an earlier version of a material. |
| 📋 Planned | Source and diff views | Compare old and new lines, including deletions, and inspect surrounding code to find gaps in a review. |
| 📋 Planned | Undo and project history | Reverse a move or reopen a named checkpoint to compare decisions across experiments. |
| 📋 Planned | Minimap and performance profiling | Stay oriented on large canvases and identify which interactions cause slow frames. |
| 📋 Planned | Agent terminals | Work with an existing agent session in a pane, point it at a block and watch related evidence appear nearby. We are evaluating xterm.js for the terminal UI. |
| 🔭 Exploring | Tracked files | Detect source changes and flag uncertain line matches for review before moving a link. |
| 🔭 Exploring | Offline tiling | Bring the article and block views into a shared HTML file so recipients can choose their own reading layout. |

[Local workspace](#local-server-projects-on-disk) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT license](LICENSE)

## Setup

`npm install` installs the development dependencies, TypeScript and esbuild. There is no runtime dependency. Strict TypeScript covers `core/state`, `core/persist`, and `core/frontend` (`npm run build:state`, `npm run build:persist`, `npm run build:frontend`). `core/state/dist/commands.js` is committed, so a page build works before a fresh compile. `npm test` compiles all three, typechecks, then runs the tests. esbuild bundles the browser script (`core/lib/render.mjs`).

## Build a review

```bash
node core/build.mjs examples/agent-hub --check
node core/build.mjs examples/agent-hub
open examples/agent-hub/out/index.html  # macOS
node core/build.mjs <review> --check     # validate only
```

The description format is in **`docs/FORMAT.md`**. To review a new PR you write a new `review.json` (plus its explanation files) and change nothing in `core/`.

## Static workspace demo (projects and canvases)

```bash
node core/workspace.mjs examples/workspace/workspace.json   # → examples/workspace/out/index.html
open examples/workspace/out/index.html
```

The format is in [FORMAT.md](docs/FORMAT.md#workspace-projects-and-canvases--canvas-workspace1). The browser check `node core/tools/cdp_workspace.mjs examples/workspace/out/index.html` covers switching projects and canvases, and returning to the same canvas, zoom and position after a switch and after a reload.

## Projects (shared blocks, independent canvases)

```bash
node core/project.mjs examples/project-shop/project.json   # check a project: blocks by namespace, links, canvases
examples/projects/build.sh                                  # → examples/projects/out/index.html
open examples/projects/out/index.html
```

On the projects start page:
- **create a project** by name, starting from a prepared set of blocks;
- **add named canvases**;
- **place blocks** from the canvas's "+ Блок" panel;
- **take a block off** with "×" in its header (the block stays in the project);
- **place a missing link target** with "+ на полотно", shown next to any link whose target is not on this canvas.

An arrow appears when both its ends are on the canvas. On this page the projects, canvases and placements are kept in this browser. The local server below keeps them in files. The format is in [FORMAT.md](docs/FORMAT.md). The browser check is `core/tools/cdp_projects.mjs`.

## Tiling demo

After fixture setup run `examples/tiling/build.sh` and open the generated file `examples/tiling/out/index.html`. Split a pane to see an overview and a detail of the same canvas. Pane layout and cameras are local to the browser. This demo uses LocalStore in memory. The local server has its own GUI for disk-backed projects.

## Two views of one canvas

Run `examples/dual-views/build.sh` after the fixture setup and open the generated file `examples/dual-views/out/index.html`. Follow a link from the explanation on the left to code on the right. The two panes share placements and pins, with separate cameras and navigation histories. This demo keeps project edits in memory until reload.

## Local server (projects on disk)

```bash
node core/serve.mjs ~/canvas-projects                    # one folder per project; loopback only; Ctrl+C stops it
node core/cli.mjs open ~/canvas-projects                 # in a second terminal: the browser, already logged in
```

**Multi-pane workspace.** After `cli.mjs open` signs you in, open `/workspace` on the same host and port in the same browser profile. The original single-pane GUI remains at `/`. Select a project and collection, then choose **Поруч** for another view of the same collection. Each pane keeps its camera. The server shares placements, pins and imported blocks. The pane tree and cameras live in browser storage.

**Read beside the map.** In the second pane, select **Послідовне**. Choose **Усі блоки** for the collection’s reading order or select a tour to read its steps, including repeated blocks with distinct captions. Use **Відкрити поруч** on a step to inspect the referenced block and lines in another pane. The host reuses a recent compatible pane or creates one. **Назад** in the destination restores its previous view. Reading positions are local to the browser profile. A Git revision mismatch makes the target unavailable.

**Explore links.** Expand the incoming and outgoing lists below a block. In **Послідовне**, follow an inline reference or list item to inspect the target below the current step. **Додавати нижче** keeps the chain visible. **Замінювати** reuses the card with local history. The choice applies across this workspace on the next transition. **До кроку** locates an occurrence in the article. **У панель** lets you select a destination by click or number, or split if needed. Escape cancels the choice. Links in Block View open in place. A target outside the collection is marked and can be read without adding it. A `see` chip navigates without adding a relation to either list.

The workspace starts dark. The theme button switches to the named theme and remembers your choice in this browser.

Read a collection or add a tour from a JSON file with the CLI:

```bash
node core/cli.mjs read ~/canvas-projects <project> <collection>
node core/cli.mjs tour ~/canvas-projects <project> <collection> <tour.json>
```

The [Collection tour format](docs/FORMAT.md#tours-of-a-collection) supports repeated blocks with separate comments. These commands manage tour data. The workspace shows that data in the spatial panes, the sequential view, and block view, including the link lists above.

The data lives in files: `<project>/project.json`, a file per changed canvas in `canvases/`, imported material in `blocks/` ([FORMAT.md](docs/FORMAT.md), "Projects on disk"). Every change from the page and from the agent goes through one queue in the server and is confirmed only after the write. While the reader drags a block, the agent's changes to that canvas wait. The bar shows "збережено", "не збережено (N)", a write error, or "немає з'єднання"; after a reconnect the page reads the confirmed state again.

**The token.** The token is generated once and stays in `<folder>/.server-token` (readable by you only), and the server also writes it to `.server.json` for the CLI. `cli.mjs open` passes it to the browser in the URL fragment. A browser never sends the fragment to the server, and the page removes it from the history at once and keeps an HttpOnly cookie instead. Nothing prints the token. Do not read `.server-token` or `.server.json` into a log, a note, or a command, and do not paste the token anywhere. Anyone who can read your home folder can read the token, as they can read the projects.

**The agent** works through the running server, whether a page is open or not. Limits, retries, and which edits belong in a description before the server starts are in [the agent guide](docs/AGENT_GUIDE.md).

```bash
node core/cli.mjs list ~/canvas-projects
node core/cli.mjs pins ~/canvas-projects <project> <collection>
node core/cli.mjs import ~/canvas-projects <project> <folder with index.html> --title "…" --canvas <canvas> [--x N --y N]
node core/cli.mjs cmd ~/canvas-projects '{"kind":"pin.add","id":"a-1","project":"…","canvas":"…","pin":{"id":"k1","x":0,"y":0,"note":"…"}}'
```

The import copies the material into `blocks/<id>/` and keeps relative paths, so the block still opens after the agent's folder is gone. Given a folder, it takes the whole folder; given one `.html` file, only that file and the local files it names (`src`, `href`, `poster`, `srcset`). For resources named from CSS or scripts, pass the folder. The page shows it in a sandboxed frame that has no access to the page or the API. A retry with the same `--op` (or command `id`) is applied once. If `--canvas` was wrong, the same `--op` with the corrected canvas places the block; the place id is `<op>.place.<canvas>`. `list` and `pins` only read.

**Checks:**
- the unit tests run in `npm test`;
- `node core/tools/cdp_persist.mjs` drives the browser;
- `node core/tools/persist_demo.mjs <new folder>` replays the whole path with the real processes and shows the files.

## Check

```bash
npm test             # unit tests: format, code from git, page data
npm run check        # unit tests + every browser check on the examples
```

Several reviews are checked at once (`CANVAS_JOBS`, default 3; `CANVAS_JOBS=1` runs them one at a time). Runs do not share anything: each check has its own Chrome profile and a free port, each review builds into its own `out/`, and `cdp_layout` builds its variants into a folder of its own run. On 7 reviews this takes 198 s instead of 347 s.

The browser checks drive headless Chrome over the DevTools protocol (`core/tools/cdp_*.mjs`). They pick their samples (a link, a block, lines) from the page itself, so they run on any review:

| Check | What it covers |
|---|---|
| `cdp_page` | every block rendered, one wire per link, no overlaps, no network, header drag, pan, clean copy, pins, reset, zoom, themes |
| `cdp_arrow` | the arrow menu (both ends, lengths, glide, flash, back), line tags, wire middles, links from code blocks, sync between two windows |
| `cdp_split` | two panes, "open in the other pane", back in that pane, shared layout, the divider |
| `cdp_layout` | moves and pins survive reload and rebuild, new groups on free space, overlap warning, separate state per review, baked layout, reset, wide comments |

Tours are not run in a browser. The build checks every tour target, and the unit tests check the deep links (`#tour=<id>&step=<n>`).

## Look at a canvas (for an agent)

```bash
node core/tools/look.mjs <review>               # overview.png + summary.json: fit scale, overlaps, the 5 longest arrows
node core/tools/look.mjs <review> --focus Q2    # the block at scale 1, one picture per target, the route if it reads
```

The page is built into a temporary folder and opened in a clean browser profile, so the reader's stored positions never affect what look shows. Results go to `<review>/out/look/` (gitignored). The summary is also printed. `geometry.json` holds every block and every link.

## Layout

| Path | What it holds |
|---|---|
| `core/serve.mjs`, `core/cli.mjs` | local server and agent commands |
| `core/persist/` | project files, queue, HTTP/SSE and workspace hosts |
| `core/state/` | typed commands and the Collection read model |
| `core/frontend/` | canvas views, gestures, rendering and pane layout |
| `core/build.mjs` | standalone review CLI |
| `core/lib/describe.mjs` | the description: load, check, normalize |
| `core/lib/source.mjs` | code at the reviewed commit; line checks |
| `core/lib/render.mjs` | page data: links, Markdown, embedded images, author colours |
| `core/lib/build.mjs` | the build as a function |
| `core/template.html`, `core/split.html` | the page |
| `core/tools/` | browser checks and layout inspection |
| `examples/demo-a`, `examples/demo-b` | two reviews of the same fixture repository with different ids, authors, groups and tours |

## Final Vision

**Concept previews · simulated projects and agent activity**

### Build knowledge for every project

Inspect tracking code in Frame Lab, compare experiments in Shop API, then open Agent Hub. Zoom out from a single investigation to see how separate reviews, test runs and follow-up work connect.

![Three project views, ending on a map of 103 blocks grouped into six investigations](docs/media/vision-projects.gif)

### Knowledge grows

Ask an agent whether a cancelled job can still start. Follow the code, the lifecycle diagram and a simulated test as they appear around the terminal. Fast forward to see how one question grows into a connected record of the investigation.

![A stationary terminal surrounded by new code, a diagram and a test, then a time-lapse of the growing project](docs/media/vision-growth.gif)

Project switching already works in the local Workspace. The sidebar design, embedded agent terminal and live creation of linked code shown here illustrate future interactions.
