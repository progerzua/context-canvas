# Context Canvas

**Shared Context for Humans and AI**

A project collects more than source files. Keep the experiment, the explanation, the review question and the exact lines behind a decision together. Follow the links when you want to check a claim, then come back to where you were reading.

[**Live Demo**](https://progerzua.github.io/context-canvas/) · [Quick start](#quick-start) · [Roadmap](#roadmap) · [Start with your AI agent](#start-with-your-ai-agent)

## Embed a review without npm

The [prebuilt renderer](docs/INTEGRATION.md) runs with Node.js and uses Git only for Git sources. Use the review schemas for structured authoring, [canvas-review/1](schemas/canvas-review-1.schema.json) or [canvas-review/1.1](schemas/canvas-review-1.1.schema.json) with Diff blocks, then run the CLI check for references and revision-specific lines. From a source checkout, run `npm ci` and `npm run renderer` with zip installed to create the integration archive.

## Start with your AI agent

Copy this prompt into Codex, Claude Code or another coding agent in your project. Replace `<PR URL>` with your pull request URL or the base and head revisions.

```text
Help me understand this pull request: <PR URL>

Create an interactive visual review using Context Canvas.
https://github.com/progerzua/context-canvas

Read docs/STATIC_REVIEW_GUIDE.md before you start.

Tell the story of the change. Explain why it matters, how it
works, and what could go wrong.

Use diagrams to explain complex ideas, connect your findings
to actual source code, and include relevant test results.

Give me a guided tour through the most important changes.
Make it easy to explore the details on my own.

Be explicit about what you've verified and what remains
uncertain. Check the entire diff, including deleted code.

Deliver a single self-contained HTML file I can open offline
and share with others. Keep my repository unchanged.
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
| **Static Canvas · Beta** | Share one offline HTML file. Split the same map into two views, each with its own pan and zoom. |
| **Local Workspace · Experimental** | Run a local server. Arrange maps, articles and individual blocks in resizable panes. Follow backlinks and receive live CLI updates. Interfaces and storage may change. |

The Agent Hub review is in English. Static controls support English and Ukrainian. The Workspace and earlier recordings use Ukrainian. This preview uses the internal package name `canvas-lib`. There is no npm publishing step.

## Quick start

Use Node.js 22, npm, Git and Bash. Run from the repository root on macOS or Linux.

```sh
npm ci
node core/build.mjs examples/agent-hub --lang en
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

## Move blocks

A static review opens in **Рух** (Pan) with its blocks **locked**, so reading never moves them by accident: dragging a block's header pans the view instead.

1. Press **🔒 Закріплено** (**🔒 Locked**) next to the modes. It turns into **🔓 Відімкнено** (**🔓 Unlocked**).
2. In Pan, drag a block by its header.
3. Press the button again to lock. The new positions stay; a drag still in progress is cancelled.

The lock belongs to the pane and is never stored: a new Split pane and a reopened page start locked. Esc leaves a mode or a tour but does not unlock. Links, zoom, copy, pins, tours, **Скинути розкладку** (Reset) and **Експорт розкладки** (Export) work while locked. Nothing on the page changes the description or its files.

**Where the lock applies.** A review page opened from disk, both of its Split panes, a report served over HTTP by the [prebuilt renderer](docs/INTEGRATION.md), and a Project canvas page opened on its own.

**Where it does not.** The Workspace and its panes, and the canvases opened inside the offline start pages that `core/workspace.mjs` and `core/projects.mjs` write. Those start pages are a Workspace shell: blocks drag at once, and moves are kept as before.

## Roadmap

Our unit of work is a project. We want a person or agent to return months later and reconstruct a decision from its explanations, experiments and source evidence.

### ✅ Available

| Feature | What it does |
| :--- | :--- |
| **One-file reviews** | Share one offline HTML file. Readers only need a browser. |
| **Code and evidence** | Link diagrams, comments and test results to exact lines of code. |
| **Code Tours** | Guide readers through a change step by step. |
| **Static Split** | See the same map twice in one HTML file. Zoom in on code on the right while keeping the overview on the left. |
| **Static backlinks** | Follow a line marker or arrow back to the question about that code. |
| **Changes with both sides** | Show a change unified with old and new line numbers, removed and added lines, from Git or from frozen hunks. Point one comment at `D1:base:121` and `D1:head:121`: the removed check and the new action. |
| **Syntax highlighting** | Highlight the full Prism 1.30 language catalog when the page is built. The page carries only checked token data; unknown languages stay plain text. |
| **Reading lock** | Open every static review with blocks locked against accidental dragging, and unlock them when you want to rearrange. |
| **Git change highlighting** | Mark added and modified lines in code blocks, which show the new version. |

### 🧪 Experimental

| Feature | What it does |
| :--- | :--- |
| **Project workspaces** | Group investigations into collections and resume each where you left off. |
| **Tiling Manager** | Split any pane horizontally or vertically. Keep a map on the left, a tour article at top right and its source code below. |
| **Workspace link lists** | Explore incoming and outgoing links directly in Sequential and Block views. |
| **Agent CLI** | Let agents import HTML, arrange blocks, leave pins and create tours while you read. |

### 🚧 Planned

| Feature | Why it matters |
| :--- | :--- |
| **Live Authoring API** | Agents will add code from specific Git commits and link explanations to exact lines through the local server. Updates will appear in the Workspace without a reload. |
| **Source snapshots** | Keep the reviewed file and its origin available after a rebase or lost checkout. |
| **Versioned edits and batches** | Preview changes together, catch conflicts and restore earlier versions. |
| **Source View** | Browse any file in the repository, including code outside the blocks selected for review. |
| **Side-by-side Diff** | Compare two revisions in two columns and switch between versions. The unified Diff block is available now. |
| **Diff in the Workspace** | Read and import Diff blocks in Projects. Today a Project refuses them before writing anything, and so do the local Workspace and the projects start page. The offline workspace start page shows a review with Diff blocks as its own static page, and the Sequential and Block views mark a Diff block as unavailable. |
| **Undo and project history** | Reverse a move or revisit a named checkpoint to compare experiments. |
| **Minimap and performance profiling** | Find your way around large maps and identify what makes navigation slow. |
| **Agent terminals** | Point a running agent at a block and see its findings nearby. We’re evaluating xterm.js for the terminal. |

### 🔭 Exploring

| Feature | Why it matters |
| :--- | :--- |
| **Tracked files** | Flag uncertain line matches before moving links to updated code. |
| **Offline tiling** | Bring the Workspace’s flexible mix of maps, articles and blocks to a single offline HTML file. |

[Local workspace](#local-server-projects-on-disk) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT license](LICENSE)

## Setup

`npm install` installs TypeScript, esbuild and Ajv for development and schema tests, and `diff` (jsdiff) and `prismjs`, which the builder uses to read Git changes and highlight code. The standalone renderer bundles both and needs no installed packages. Strict TypeScript covers `core/state`, `core/persist`, and `core/frontend` (`npm run build:state`, `npm run build:persist`, `npm run build:frontend`). `core/state/dist/commands.js` is committed, so a page build works before a fresh compile. `npm test` compiles all three, typechecks, then runs the tests. esbuild bundles the browser script (`core/lib/render-assets.mjs`).

## Build a review

```bash
node core/build.mjs examples/agent-hub --check
node core/build.mjs examples/agent-hub --lang en
open examples/agent-hub/out/index.html  # macOS
node core/build.mjs <review> --check     # validate only
```

The description format is in **`docs/FORMAT.md`**. To review a new PR you write a new `review.json` (plus its explanation files) and change nothing in `core/`.

## Local server (projects on disk)

```bash
node core/serve.mjs ~/canvas-projects                    # one folder per project; loopback only; Ctrl+C stops it
node core/cli.mjs open ~/canvas-projects                 # in a second terminal: the browser, already logged in
```

**Tiling Manager.** After `cli.mjs open` signs you in, go to `/workspace` in the same browser profile on the same host and port. Select a project and collection. Choose **Поруч** to add a pane on the right, then **Нижче** in that pane to split just the right side. Drag dividers to resize. The browser remembers the layout and cameras. The server shares placements, pins and imported blocks.

**Read beside the map.** In the upper-right pane, select **Послідовне**. Choose **Усі блоки** for the collection’s reading order or select a tour to read its steps, including repeated blocks with distinct captions. Use **Відкрити поруч** on a step to inspect the referenced block and lines in another pane. The host reuses a recent compatible pane or creates one. **Назад** in the destination restores its previous view. Reading positions are local to the browser profile. A Git revision mismatch makes the target unavailable.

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

`npm run check` also runs three checks on their own samples, without arguments:

| Check | What it covers |
|---|---|
| `cdp_anchors` | two writings of one address in one block: separate arrows, tags and return paths |
| `cdp_lock` | the reading lock on a page from disk and over HTTP: a locked header drag pans, unlock, move, relock, a drag cancelled by relocking, Esc, Reset |
| `cdp_diff_copy` | Diff display, side addresses, and copy (CRLF, tabs, empty lines, a selection across highlighted text) |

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
