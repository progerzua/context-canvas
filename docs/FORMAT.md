# Review description format · `canvas-review/1` and `canvas-review/1.1`

A review is a folder that holds `review.json` and its own files (explanations, images). You build it with

```bash
node core/build.mjs <folder or review.json> [--out <dir>] [--check]
```

`--check` only validates. Any problem stops the build and is reported together with its place in the description, for example `blocks[3] (Q1).refs[0]: points at missing block C9`. Examples: `examples/demo-a/`, `examples/demo-b/`.

See the Draft 2020-12 schemas [canvas-review-1](../schemas/canvas-review-1.schema.json) and [canvas-review-1.1](../schemas/canvas-review-1.1.schema.json), and the [offline integration guide](INTEGRATION.md). Use `--lang en` for English static controls, or omit it for Ukrainian.

## Versions: `/1` and `/1.1`

`canvas-review/1.1` is a minor extension of `canvas-review/1`. A 1.1 description may say everything a 1 description says, with the same meaning, and adds [Diff blocks](#diff-canvas-review11) and [side addresses](#links) such as `D1:base:121`.

| Description | beta.3 renderer | beta.4 renderer |
|---|---|---|
| `canvas-review/1` | works | works unchanged, the same addresses and ids |
| `canvas-review/1.1` without Diff | refused (unknown version) | works |
| `canvas-review/1.1` with Diff and sides | refused | works; checked by the 1.1 schema and `--check` |
| `canvas-review/1` with a Diff block or a side address | refused | refused with the hint to write `"format": "canvas-review/1.1"`; never ignored |
| any other version | refused | refused, naming the versions it reads |

**Moving from 1 to 1.1:** change `"format"` to `"canvas-review/1.1"`. Nothing else changes: the same blocks, links, tours and layout give the same page. Move when you need a Diff block, a side address, or an explicit `lang` beyond `py`, `md` and `text` (accepted in 1 with a warning). The schema to check against is chosen by `format`, never by `$schema`.

## The top level

```json
{
  "format": "canvas-review/1",
  "id": "shop-money",
  "title": "Shop · гроші в Decimal",
  "storageKey": "…",
  "sources": { "main": { "repo": "../fixture/repo", "base": "v1", "head": "v2" } },
  "authors": { "reviewer": { "name": "Рев'юер", "color": { "light": "#8250df", "dark": "#b392f0" } } },
  "groups":  { "decisions": { "title": "Рішення", "place": "row" } },
  "blocks":  [ … ],
  "tours":   [ … ],
  "layout":  "layout.json"
}
```

| Field | Required | Meaning |
|---|---|---|
| `$schema` | no | Nonblank editor hint, never fetched by the builder. Omit for beta.2. |
| `format` | yes | `"canvas-review/1"`, or `"canvas-review/1.1"` for Diff blocks and side addresses. |
| `id` | yes | A stable review id, `[a-z][a-z0-9_-]*`. The reader's saved layout and pins are keyed by it, so never change it once a review is shared. |
| `title` | no | The page title. Defaults to `id`. |
| `storageKey` | no | The browser storage key prefix. Defaults to `canvas:<id>`. Set it only to keep an existing one. |
| `sources` | for code from git or a folder | Named sources: git `{ "repo", "base"?, "head" }` or a plain folder `{ "dir" }`. Relative paths resolve from the folder of `review.json`, and `~/` works. `base` and `head` are anything git understands (a SHA, a tag, a branch); each is resolved once to a full commit. Without `base` there are no "added" marks and no Git Diff blocks. |
| `authors` | for comments | `key → "Name"` or `{ "name", "color", "legend" }`. `color` is `"#rrggbb"` or `{ "light", "dark" }`. The key becomes a CSS class, so use `[a-z][a-z0-9_-]*`. |
| `groups` | no | `key → "Title"` or `{ "title", "place" }`. Blocks in a group are placed and moved together. `place` is one of `auto`, `row`, `column`, `left`, `right` (used by the layout, task 4). |
| `blocks` | yes | See below. |
| `tours` | no | See below. |
| `arrange` | no | What goes together, without pixels (see "Arrange" below). |
| `layout` | no | Positions baked into the build: a path to a `layout.json` exported from the page, or `{ "C3": { "x": 0, "y": 0 } }`. The reader's own moves always win over it. |

Unknown fields are errors everywhere, so a typo never passes silently.

## Blocks

Every block has `id` and `kind`, and may have `group`, `width` (`"wide"` or pixels, 200–2400) and `refs`.

**Ids** match `[A-Z]\d+`, for example `C3` or `E12`. This is what the page's link syntax understands. `P<n>` is reserved for the reader's pins. The letter is free and never decides the kind; the prototype's habit (C code, E explanation, Q question, D decision or diff) is a convention only.

### `code`

```json
{ "id": "C1", "kind": "code", "path": "shop/pricing.py",
  "lines": [[1, 9, "Decimal і money()"], { "from": 16, "to": 23, "label": "податок", "anchor": { "symbol": "with_tax" } }],
  "source": "main", "note": "…", "lang": "py", "stamp": "…" }
```

- `path` is relative to the source root. Git code is read from the `head` commit itself (`git show`), never from a checkout, so the repository may be on any branch or have local changes. The "added" marks come from `git diff -U0 base..head`.
- `lines` is a list of ranges in order from top to bottom, with no overlaps. A range is either `[from, to, "label"?]` or `{ "from", "to", "label"?, "anchor"? }`. Leave `lines` out, or write `"all"`, for the whole file.
- `source` names a source. You can leave it out when there is a source called `main`, or when only one source is declared.
- Every block ends up with its exact origin (`origin` in the model): repository, path, `headRef`/`baseRef` as written in the description, and `sha`/`baseSha`, the full commits git confirmed when the code was read (`null` before that). The ranges are the block's lines.
- `anchor` is an object reserved for stage 2.5, when a range is moved to a new head. It is stored as given and ignored for now.
- `segments` instead of `lines` gives code that has already been read (`[{ "start", "label"?, "lines": [{ "n", "text", "added"? }] }]`). No source is read for it. This is used for a snapshot, such as the data of an already built page. It is checked to look exactly like read code: `start` ≥ 1, `lines` non-empty with `n` running on from `start` (`start`, `start+1`, …), `text` a string, `added` true/false (default false), and segments in order without overlap.
- `lang` names the language for highlighting. Without it the language is guessed from the path and known aliases, else the block is plain text. `"lang": "text"` keeps a block plain whatever its path says. In `canvas-review/1` the listed values are `py`, `md` and `text`; another explicit name is accepted as before, with a warning recommending 1.1. In 1.1 any language name or alias is valid. An unknown language, a line longer than 4096 characters or a highlighter failure shows plain text and never breaks the build or loses text.

### `text`

A log, a plain file or a piece of text, shown **literally**: no highlighting, and `<div>` stays text. Each line is still numbered, so links can point at it and copying gives clean text.

```json
{ "id": "T1", "kind": "text", "title": "Журнал тесту", "source": "logs", "path": "test_discount.log" }
{ "id": "T2", "kind": "text", "title": "Буквальний текст", "content": "<div>не розмітка</div>\nрядок 2" }
```

Code and text share one way of reading:
- `source` + `path`, from git at `head` or from a plain folder (`"sources": { "logs": { "dir": "files" } }`);
- or `content`, the text written inline in the description.

On top of either:
- `lines` picks ranges, `"all"` or nothing means the whole file or text;
- `lang` is optional: code guesses it from the file name, `"lang": "text"` keeps code plain, text defaults to `text`, and setting `"lang": "py"` on a text block highlights it;
- `title` replaces the file name in the header.

`content` also works for a `code` block.

**What a block remembers about where it came from** (`origin` in the model):
- the source type (`git`, `dir` or `inline`) and the relative path;
- for git, the confirmed commit (`sha`), since a folder has no revision;
- `lines`, either `"all"` or the ranges.

The page shows a revision in a block's header only when that block has one.

### `diff` (canvas-review/1.1)

The change of **one pair of files**, shown unified with two numberings (base and head), `−` and `+` marks, colours and a legend. A Diff block is described in one of two ways, never both.

**Frozen**: the hunks are in the description and no Git is read. They are shown as given: the page marks them `frozen · as given`, never as checked by Git.

```json
{ "id": "D2", "kind": "diff",
  "base": { "path": "svc/jobs.py", "sha": "405246640ba08cf8bb0ec9493a47e5e25667d137" }, "head": { "path": "svc/jobs.py" },
  "hunks": [{
    "baseStart": 120, "baseLines": 3, "headStart": 120, "headLines": 5,
    "rows": [
      {"base": 120, "head": 120, "text": "    job.validate()"},
      {"base": 121, "head": null, "text": "    if not user.can_run(job): raise PermissionError(job.id)"},
      {"base": null, "head": 121, "text": "    job.start()"},
      {"base": null, "head": 122, "text": "    audit(job, user)"},
      {"base": null, "head": 123, "text": "    notify(user)"},
      {"base": 122, "head": 124, "text": "    return job.id"}
    ]
  }] }
```

**Git**: the change `base..head` of a source, for one path or a renamed pair.

```json
{ "id": "D1", "kind": "diff", "source": "main", "path": "svc/jobs.py", "context": 3,
  "select": [{ "side": "base", "from": 121, "to": 121 }] }
{ "id": "D9", "kind": "diff", "paths": { "base": "svc/before_name.py", "head": "svc/after_name.py" } }
```

| Field | Form | Meaning |
|---|---|---|
| `base`, `head` | frozen | `{ "path", "sha"?, "mode"?, "noNewlineAtEnd"? }`, or `null` for a missing side: a new file has `base: null`, a deleted one `head: null`. `sha` is a full commit supplied by the author (not verified). `noNewlineAtEnd: true` says that side's last line has no newline. |
| `hunks` | frozen | The hunks in order. Each gives `baseStart`, `baseLines`, `headStart`, `headLines` as Git numbers them, and `rows`. |
| `rows` | frozen | `{ "base", "head", "text" }`. Both numbers: a context line (base 122 is head 124). Only `base`: a removed line. Only `head`: an added line. A replacement is a removal and an addition. `text` is one line without its `+`/`-`/space; a CRLF line keeps its `\r`. |
| `source` | git | A git source with `base` and `head`. Optional when there is one source or one called `main`. |
| `path` / `paths` | git | `path`: the same path on both sides. `paths: { "base", "head" }`: a rename. Exactly one of the two. |
| `context` | git | Lines of context around each change, default 3, `0` allowed. |
| `select` | both | `[{ "side": "base" | "head", "from", "to" }]`: show only the hunks that meet these lines of that side. Whole hunks, each once, in order. A selection that meets no hunk is an error naming the hunks there are; no neighbouring hunk stands in. Without `select` every hunk of the pair is shown. |
| `title`, `lang`, `note` | both | As for code. The language comes from `lang`, else from the path; `"lang": "text"` keeps the block plain. |

**Numbering.** Git's convention: `baseStart..baseStart+baseLines-1` on base and the same on head. A side with no lines in a hunk (`baseLines: 0`) gives the line after which the other side's lines go, `0` at the start of the file. Each side's numbers run on in its hunk without a gap, hunks are in order without overlap, every row has at least one number, and no number of a side appears twice. Each problem is reported with its place, for example `blocks[1] (D2).hunks[0]: "baseLines" is 9, but the rows have 7 base lines`.

**Statuses.** `add` (no base), `delete` (no head), `modify`, `rename` (another path, with or without changed lines) and `mode` (only the file mode changed). A pure rename and a mode-only change have no rows: the page shows what changed in the file's metadata. A binary file and a pair without any textual change are build errors; no rows are invented.

**Git reading.** Both refs are resolved once to full commits before anything is read; content never comes from a checkout. The builder runs `git diff` with color, external diff and textconv off, fixed `a/`/`b/` prefixes, UTF-8 paths, rename detection, a fixed diff algorithm and hunk merging, and paths as plain arguments (no shell), each taken literally, never as a pattern. A rename Git does not pair (too little in common) is read as the two files' versions. Arbitrary `.diff` files are not an input.

**Highlighting.** Each side is highlighted on its own, within a whole hunk, and the state resets at a gap between hunks. A context line takes its head highlighting. A hunk that starts inside a multi-line comment or string has no state from above its start, so its first lines may be coloured as code.

**Copying.** Copy gives the code text only: no numbers, marks, tags or buttons. A CRLF line ends with one newline; tabs, spaces and real empty lines are kept.

### `explain`

```json
{ "id": "E1", "kind": "explain", "title": "Що змінилось", "meta": "2026-12-02", "file": "explain/money.html" }
```

The body is exactly one of `html` (an inline string) or `file` (a `.html` or `.md` file next to the description; it may contain local images).

### `comment`

```json
{ "id": "Q1", "kind": "comment", "author": "reviewer", "label": "Округлення двічі?", "badge": "питання",
  "html": "<p>…</p>", "refs": [["C1:12-13", "округлення в line_total"], "D1"] }
```

`author` must be declared in `authors`, and the colour comes from there. A decision is a comment by a decision author, usually in a `decisions` group. Keep facts and opinion visibly apart in its text.

## Links

There are two ways to write a link, and both draw an arrow, highlight the target lines and add a tag:

- `refs` on the block: a list of `["C3:10-12", "text"]` or just `"C3"`. They are shown as the block's list of links.
- Inside a body (`html` or a file): `[[C3:10-12|text]]` is an inline link, `[[C3]]` links to a whole block, and `[[see:C3]]` is a chip with no arrow.

The target is `ID`, `ID:line` or `ID:from-to`. A line range needs a code or text block. The build checks that the target block exists, and that every linked line is one the target block actually shows (not merely one that exists in the file).

**Diff addresses** (canvas-review/1.1). A Diff block has two numberings, so a line address names its side:

- `D1` is the whole block;
- `D1:base:121` and `D1:head:121` are two different lines (in the example, the removed check and the new action), `D1:base:120-122` a range of one side;
- `D1:121` is refused for a Diff block, with both forms in the message; `C1:121` for code and text is unchanged, and a side on them (`C1:base:3`) is refused.

A context line has two addresses, `D1:base:122` and `D1:head:124`, for one row. A replacement has two targets that never merge: their links, arrows, focus and highlighting stay apart. A side range takes only that side's lines: `D1:base:121-122` skips the head lines added between them. Every number of a range must be shown on its side; a gap is an error naming what the side shows.

## Tours

```json
{ "id": "base", "title": "Що змінилось", "steps": [
  { "title": "money()", "focus": ["E1", "C1:8-9"], "caption": "…", "note": "…" } ] }
```

- `id` is used in links (`#tour=base&step=2`).
- `focus` lists blocks or ranges, Diff sides included (`"D1:head:121-123"`). The prototype's `["C1", 8, 9]` form also works.
- `caption` is required, at most three sentences (checked at build time).
- `note` is an optional remark shown above the caption, for example "the tie between this comment and the lines was our choice".

The page builds the tour buttons from `tours`, in order, using their titles.

## Arrange: what goes together

```json
"arrange": {
  "rows":    [["E1", "E2", "E3"], ["D1", "D2"]],
  "columns": [["C1"], ["C2", "C3"], ["C17", "C18"]],
  "near":    { "Q2": "C1:107", "R3": "C17:42", "Q9": "C3" }
}
```

You say what is read together, and the page computes the coordinates from the measured block sizes.

- **`rows`** lie on top, one row under another, with each row's blocks left to right.
- **`columns`** stand under the rows, side by side, with each column's blocks top to bottom.
- **`near`** puts a block in a lane to the right of its target's column, at the height of the target line (or at the top of the target block when no line is given). A lane is as wide as its widest block. Blocks near the same column keep the order of their lines and never overlap.
- A block goes in one place only. A block that appears in two sequences, or in a sequence and in `near`, is an error that names both places. The target of `near` must be in `columns`, and its line must be shown.
- Blocks that `arrange` does not mention follow the automatic rules and stand below the arranged part.
- Where positions come from, highest priority first: the reader's own moves, then `layout` (pixels), then `arrange`, then the automatic rules.
- To check an arrangement, use `node core/tools/look.mjs <review>` (and `--focus <id>`).

## The page and the reader's arrangement

- **Automatic layout.** The page lays blocks out from general rules, with no block ids in the rules.
  - Explanations without a group go at the top, in rows.
  - Each group with `place` `row` or `auto` gets a row of its own below them.
  - Code blocks without a group go in columns, in description order, with each column at most about 2400 px tall. A group with `place` `column` is an extra column.
  - Comments without a group sit in the lanes between the columns, next to the lines they point at.
  - Groups with `place` `left` or `right` stand as a column beside everything else.
  - The layout runs after rendering, because sizes are only known once fonts and images load.
- **Where positions come from.** Highest priority first: the reader's own moves (browser storage), then the baked `layout` of the description, then the automatic layout.
  - **Export.** The "Експорт розкладки" button downloads a `layout.json` that `layout` accepts as is.
  - **Reset.** "Скинути розкладку" drops the reader's moves.
  - **Moving blocks.** A static page opens in Pan ("Рух") with blocks locked: dragging a block's header moves the view. The lock button next to the modes ("🔒 Закріплено" / "🔒 Locked") unlocks them; in Pan you then drag a block by its header, and locking again keeps the positions. The lock belongs to the pane and is not stored: every new pane and every reopened page starts locked. Esc leaves a mode or a tour but does not unlock. Reset and Export work while locked. Nothing the page does changes the description or its files.
  - **Where the lock applies.** The lock is on for:
    - a review page opened from disk, in both Split panes;
    - a report served over HTTP by the prebuilt renderer;
    - a Project canvas page opened on its own.

    It is off in the Workspace and its panes. It is also off on a canvas opened inside an offline start page (`core/workspace.mjs`, `core/projects.mjs`; the canvas URL carries `#ws=…&canvas=…`): that start page is a Workspace shell, so blocks drag at once and a move goes to its store as before.
- **What happens after a rebuild.** Blocks the reader placed never move. A new block that has no stored position takes its automatic place if that place is free. Otherwise it goes to the nearest free place. A group moves as one piece; a single block moves alone. If two of the reader's blocks overlap (because one grew), the toolbar shows "⚠ Накладаються", and a click shows the pair.
- **State per review.** Positions, pins, the "tour seen" flag and the split divider are stored under `<storageKey>:layout:v1`, `:pins:v1`, `:toured:v1` and `:split:v1`. Every page opened from disk shares one browser storage, so two reviews keep separate state only through different storage keys. Never reuse an `id` across different reviews.

## Workspace: projects and canvases · `canvas-workspace/1`

A workspace lists projects, and each project lists named canvases. Each canvas shows one review. Two canvases may show the same review. A canvas shows the review's own page, so a review with Diff blocks works here; the Project rules below, including the refusal of Diff blocks, do not apply.

```json
{
  "format": "canvas-workspace/1",
  "id": "demo-ws",
  "title": "Робочий простір · демо",
  "projects": [
    { "id": "shop", "title": "Shop", "subtitle": "demo-a, demo-b",
      "canvases": [
        { "id": "money", "title": "Гроші", "review": "../demo-a" },
        { "id": "money-detail", "title": "Гроші · деталь", "review": "../demo-a" } ] },
    { "id": "layout", "title": "Розкладка", "canvases": [ { "id": "arrange", "title": "Arrange", "review": "../demo-arrange" } ] }
  ]
}
```

`node core/workspace.mjs <workspace.json> [--out <dir>]` builds every review once into `<out>/reviews/<review id>/` and writes the start page `<out>/index.html`, which opens from disk. The page shows the projects on the left, the canvases of the active project under them, and the chosen canvas in the main area.

- **Ids.** Project ids and canvas ids match `[a-z][a-z0-9_-]*`. Canvas ids are unique across the whole workspace.
- **What is remembered.** The browser keeps:
  - the active project (`canvas-ws:<id>:project:v1`);
  - the last canvas of each project (`:last-canvas:v1`);
  - each canvas's own view, its pan and zoom (`canvas-ws:<id>:view:<canvas id>:v1`).
- **What a click does.** Clicking a project returns to its last canvas; the first time, it opens the project's first canvas.
- **View versus layout.** The view is per canvas, while block positions stay per review (`<storageKey>:layout:v1`). Two canvases of one review therefore share the arrangement of blocks but keep separate views.
- **A review page on its own** (without `#ws=…&canvas=…`) behaves exactly as before.

## Project: shared blocks, independent canvases · `canvas-project/1`

A **Project** is a topic or an engineering task. It owns **blocks** (with stable ids) and the **links** between them. A **Canvas** is a named set of **placements** of the project's blocks, and it has a view of its own. One block can be placed on many canvases; on one canvas it is placed at most once. Removing a placement never removes the block or its links.

**Diff blocks are not supported in a Project yet.** A Project whose own blocks include a Diff, or that imports a review with Diff blocks, is refused when it is loaded, before anything is written: build that review on its own. Imported HTML artifacts (below) are not affected.

Who refuses a review with Diff blocks, and who shows it:
- **Refuse it before writing:** a Project, whether it imports the review or owns a Diff block. So do the local Workspace server and the projects start page (`core/projects.mjs`), which load Projects.
- **Show it as built:** the offline workspace start page (`core/workspace.mjs`). It frames each review's own static page, so Diff blocks, side links and copy work there as on the page itself, without the lock.
- **Mark it unavailable:** the Workspace's Sequential and Block views. A Diff block that reaches them shows "Diff-блоки у Workspace ще не підтримуються", never empty code.

```json
{
  "format": "canvas-project/1",
  "id": "shop",
  "title": "Shop · гроші й перевірки",
  "sources": { "main": { "repo": "../fixture/repo", "head": "v2" } },
  "authors": { "reviewer2": { "name": "Рев’юер", "color": "#0969da" } },
  "imports": [ { "review": "../demo-a", "as": "money" }, { "review": "../demo-b", "as": "validation" } ],
  "blocks": [
    { "id": "F1", "kind": "code", "path": "shop/cart.py", "lines": "all" },
    { "id": "N1", "kind": "comment", "author": "reviewer2", "label": "Де межа знижки?",
      "html": "<p>[[money/C1:8-9]] і [[validation/C2:21-22]]</p>", "refs": [["F1:17-19", "де знижку застосовують"]] }
  ],
  "canvases": [
    { "id": "overview",    "title": "Огляд змін",     "placements": [ "money/E1", { "block": "money/C1", "x": 0, "y": 400 }, "money/Q1", "N1" ] },
    { "id": "investigate", "title": "Чому межа 100%", "placements": [ { "block": "money/C1", "x": 900, "y": 0 }, "validation/C2", "validation/Q1", "F1", "N1" ] }
  ]
}
```

(`examples/project-shop/project.json`; check it with `node core/project.mjs examples/project-shop/project.json`.)

**Required fields.** Only `format`, `id`, `title` and `canvases` are required; `canvases` may be an empty list. A project needs no PR or repository to exist.

**Block identity.**
- **The project's own blocks** (`blocks`) keep plain ids such as `F1` and `N1`, with the same kinds and rules as in a review.
- **A block of an imported review** gets the review's namespace: `<as>/<id>`, where `as` defaults to the review id. So `money/C1` and `validation/C1` are two different blocks.
- **Inside an imported review** nothing changes: its links stay local, and `C1` there means that review's `C1`.
- **A project block may link across namespaces** with `[[money/C1:8-9]]` (or `refs`). The build checks that the target exists and that the lines are shown. In a plain review, a namespaced ref is an error.
- **A review is imported at most once** per project, and namespaces are unique. To show it in two contexts, place its blocks on two canvases.

**Canvas and placement.**
- **A canvas** has an `id` (unique in the project), a `title` and `placements`.
- **A placement** is `"ns/C1"`, or `{ "block": "ns/C1", "x": …, "y": … }` with both coordinates or neither. Without coordinates the page places the block.
- **The view** (pan and zoom) is not part of the description. It is stored per canvas in the browser, as in the workspace.

**Checks, each naming its place:**
- duplicate block ids, canvas ids, placements or namespaces;
- a placement of an unknown block (a bare `C1` suggests `money/C1` or `validation/C1`);
- links to unknown blocks or namespaces;
- a line range on a non-code block;
- once the code is read, lines that are not shown.

**Compatibility.**
- **`canvas-review/1`** is unchanged. A review builds and opens on its own exactly as before, under the same storage keys (`legacy-demo-canvas:layout:v1` included).
- **`canvas-workspace/1`** reads as projects without loss (`projectsFromWorkspace`):
  - each workspace project becomes a Project that imports each of its reviews once, under the review id;
  - each canvas places all blocks of its review, with no coordinates, so the review's own layout applies;
  - two canvases of one review therefore share the same blocks.
  The workspace page and its stored views keep working until the project page replaces it (tasks 1.3–1.4).

## Project state: commands, snapshot, messages

The state the reader changes is kept by one owner, the **store**: the projects start page for now, a local server in 1.4. It covers which projects and canvases exist, which blocks are on each canvas, their manual positions, and pins. Pages only propose changes, as **commands**. The rules live in `core/state/commands.ts` (strict TypeScript, compiled to `core/state/dist/`). The camera, the selection and the tour step stay with the page; automatic positions, free places, arrows and the nearest line to a pin are computed, never stored.

**A snapshot of a canvas** (what a page shows): `{ rev, placements: { "<block>": { manual: {x, y} | null } }, pins: [{ id, n, x, y, note }], imported, tours: [ … ] }`.
- **`rev`** grows by one on every applied change of that canvas, whether it touched placements, pins or tours.
- **`tours`** is always a list: `[]` for a canvas without tours, and for state written before tours existed (a browser's stored state, a `canvas-state/1` file, a store that sends none). See "Tours of a Collection" below.
- **`manual: null`** means the page places the block itself.
- **Pins** are in world coordinates, and `n` is the number the reader sees.
- **A page accepts a snapshot only if its `rev` is not older** than the one it holds.
- **`imported: true`** means the one-time import of an earlier version's positions and pins was done for this canvas, so the page does not send it again.

**Commands.** Every command has an `id` (a retry uses the same id) and a `kind`. Canvas commands also carry `project` and `canvas`.

| kind | fields | effect |
|---|---|---|
| `move` | `block`, `expect`, `to` | sets the manual position, or `to: null` returns the block to automatic. Refused as `stale` when the current position is not `expect` |
| `place` | `block`, `to?` | puts a project block on the canvas: `to` = there, `to: null` = automatic, `to` absent = where it stood before it was taken off (else automatic) |
| `unplace` | `block` | takes only the placement off. The block and its links stay in the project, and its position is remembered |
| `reset` | `expectRev` | every block back to automatic; pins stay. Refused as `stale` when the canvas changed since `expectRev` |
| `pin.add` / `pin.note` / `pin.remove` / `pins.clear` | `pin`, `note`, `expect` / `expectRev` | pins. A note change carries the text it started from |
| `import.legacy` | `positions`, `pins` | once per canvas: old positions (only for placed blocks with no manual position yet) and old pins. Imported pins get ids no pin on the canvas has |
| `project.create` | `title`, `set` | a project needs only a name. The answer carries the new id (transliterated, at most 40 characters) |
| `canvas.create` | `project`, `title` | an empty named canvas. The answer carries its id |
| `tour.create` / `tour.step.add` / `tour.step.edit` / `tour.step.remove` / `tour.remove` | see "Tours of a Collection" | the canvas's own tours |

**Answers.** Every answer carries its `kind`.
- **Refusals** carry a `reason`: `stale`, `unknown-project`, `unknown-canvas`, `unknown-block`, `not-placed`, `already-placed`, `unknown-pin`, `duplicate-pin`, `already-imported`, `id-reused`, `bad-command`, `storage`, and for tours `unknown-tour`, `duplicate-tour`, `unknown-step`, `duplicate-step`, `last-step` or `bad-lines`.
- **The same id and the same command** gets the same answer and changes nothing, so a retry or a late duplicate never applies twice and never takes a canvas back.
- **The same id for a different command** is refused as `id-reused`.
- **`storage`** means the write failed, so nothing was recorded and a retry can succeed. Otherwise the new state and the answer are written together, in one write.

**Messages between a canvas page and the start page: a port per page load.**
1. **The page says hello.** It sends `canvas-hello { canvas }` as a window message to its parent.
2. **The start page answers with a port.** It accepts the hello only from its live frame, and only for the canvas that frame shows. It answers with `canvas-port { canvas, load }`, with a fresh `MessagePort` attached. That port is bound to this load of the page and to this canvas.
3. **Everything else goes through the port:**
   - page → store: `canvas-cmd { canvas, cmd }` (and `canvas-op { op, id, canvas, block }` until the page sends commands);
   - store → page: `canvas-state { canvas, snapshot }` (the first one right after the port) and `canvas-result { canvas, result, snapshot }`.
   - Messages the page sends before its port arrives wait in a queue.

**What this guarantees:**
- **No loss on a switch.** A command posted just before the page goes away (a click on another canvas) still reaches the store, because the port carries it. A window message would arrive with a `null` source and could not be trusted.
- **Window messages carry nothing else.** The start page takes nothing but `hello` from them, and never accepts a null source.
- **A port speaks only for its own canvas.** A message addressed to another canvas, or a command for another canvas, is not applied.
- **Old ports are closed after a grace period** (5 s), so commands still on their way are received. Answers go only through the current port of the canvas the frame shows; a late answer for a page that is gone reaches nobody, and the new page gets the confirmed snapshot with its own port.

### Tours of a Collection

A **Collection** is, for now, a canvas: its members are the canvas's placements, in the order they were declared (a move never changes that order; a block placed back comes last). A **tour** of a Collection is its author's route through its members. The read model (`core/state/collection.ts`: `readCollection`) gives the members, their manual positions, the tours and the imported routes of one Collection, with no page.

```json
{ "id": "cents", "title": "Центи", "steps": [
  { "occurrence": "round", "block": "money/C1", "range": [8, 9], "caption": "Округлення.", "title": "Код" },
  { "occurrence": "again", "block": "money/C1", "range": [12, 13], "caption": "Те саме місце, інше питання." } ] }
```

- **One target per step.** `occurrence` is the step's stable id in its tour (`[a-z0-9][a-z0-9_-]*`): the same block twice is two occurrences, each with its own caption. A step is addressed by project, collection, tour and occurrence, never by its number.
- **Targets.** A new step names a block placed on this canvas. A `range` is `[from, to]` and is accepted only when the store knows the block's lines and the block shows every one of them. A store without line data (a page's LocalStore), or a block whose code cannot be read, refuses a new or changed range as `bad-lines`; steps without ranges work.
- **The target never changes.** Another block is a new occurrence (`tour.step.remove` + `tour.step.add`).
- **A block taken off the canvas** is never refused because of a tour. Its steps stay, with their range and caption, and read as `off-collection`; they read as `on` again when the block is placed back. While it is off, a step's text can change, its range cannot (neither changed nor removed).
- **A tour has steps.** Its last step is not removed alone (`last-step`): the tour is removed with `tour.remove`.

| kind | fields | refusals |
|---|---|---|
| `tour.create` | `tour` | `duplicate-tour`, `unknown-block`, `not-placed`, `bad-lines` |
| `tour.step.add` | `tour`, `step`, `before` (an occurrence, or `null`: at the end) | `unknown-tour`, `duplicate-step`, `unknown-step`, `unknown-block`, `not-placed`, `bad-lines` |
| `tour.step.edit` | `tour`, `occurrence`, `set: { caption?, title?, range? }`, `expect` (the whole step) | `stale` (with the current step), `unknown-tour`, `unknown-step`, `not-placed` (a range off the canvas), `bad-lines`. `title: ""` and `range: null` remove them |
| `tour.step.remove` | `tour`, `occurrence`, `expect` (the whole step) | `stale`, `unknown-tour`, `unknown-step`, `last-step` |
| `tour.remove` | `tour`, `expect` (the whole tour: title, steps in order, every field) | `stale` (with the current tour), `unknown-tour` |

The answers of `tour.create`, `tour.step.*` carry the tour after the change; `tour.remove` carries its id. Every applied one adds one to the canvas `rev`.

**Line data.** The catalog carries `lines`, by block set (a project) and then block id: `C1` of two projects or two reviews can show different lines.
- **On demand.** The disk store never reads code to open or reload a folder. It reads one project's code (`linesOfProject`) only when a command of that project names lines (a range in `tour.create` or `tour.step.add`, a new range in `tour.step.edit`), and not for a retry of an answered id.
- **Kept by a key** (`linesKeyOfProject`): the text of `project.json`, the description of every review it imports, and the commits its git sources' `head` and `base` resolve to now (one `git rev-parse` per repository). A change of any of them (an import into this project, a branch that moved) reads the code again; an import into another project does not.
- **Volatile.** A plain folder source (files that change with no commit), or a ref that cannot be resolved, has no such key: its lines are never kept, they are read for every command that names lines.
- **If code cannot be read**, its blocks have no lines: the project and its tours still load whole, nothing of a tour is dropped or rewritten, only new ranges on those blocks are refused (`bad-lines`).

**Origin of blocks.** `GET /api/collection` also answers `provenance: { "<gid>": { ok: true, value: { namespace, sourceId, path, sha } } | { ok: false, errors } }` for every block of the project (`core/state/reading.ts` `normalizeProvenance`).
- `sha` is the full commit the git source's head resolves to now. It is found with `git rev-parse`, never from the code.
- `sha` is `null` for a folder source and for text written into the description.
- A head that does not resolve gives an error entry; no SHA is guessed.
- The answer is kept while `project.json`, the imported reviews and the files of the refs (loose, packed, a followed `HEAD`) stay the same. git is asked again when any of them changes, and every time when that cannot be told from files (a ref expression, reftable, a `.git` file).
- It is a field of the response only: nothing is written to disk.

**Imported routes.** The tours of an imported review are read, never rewritten, as routes `<ns>/<tour>` (`kind: "imported"`, apart from the Collection's own tours). A Collection shows the routes of every namespace that has at least one block on it; a route hides with the last such block and comes back the same with the first. An old step keeps all its targets in order (`kind: "group"`): never split, its caption never repeated. Targets off the Collection are marked `off-collection`.

## Projects on disk · `canvas-state/1`, `canvas-store/1`

A folder of projects is the store of the local server (1.4). The adapter is `core/persist` (strict TypeScript; `node core/persist/node.mjs` binds it to the file system).

```
<root>/<project>/project.json            canvas-project/1, as above
<root>/<project>/canvases/<canvas>.json  canvas-state/1: one canvas, its whole state; canvas-state/2 while it has tours
<root>/<project>/.store.json             canvas-store/1: the project's creation order and answers
<root>/.store.json                       canvas-store/1: answers of ids that belong to no project
```

**A canvas file** (`canvas-state/1`):

```json
{ "format": "canvas-state/1", "id": "main", "title": "Main", "order": 4, "rev": 2,
  "placements": [ "T1", { "block": "T2", "x": 300, "y": 40 } ],
  "pins": [ { "id": "k1", "n": 1, "x": 1, "y": 2, "note": "тут" } ],
  "remembered": {}, "imported": false,
  "done": [ { "id": "op-4", "seq": 3, "fp": "…", "result": { "ok": true, "kind": "move", "…": "…" } } ] }
```

- **Fields.** `id` equals the file name. `placements` are written as in `project.json`. `remembered` and `imported` are as in the state contract. `order` exists only for a canvas created by a command.
- **`done`** holds the answers of the command ids that changed this canvas: the fingerprint and the result. `seq` orders the answers of the whole store.
- **`canvas-state/2`** is the same file with `"tours": [ … ]` (a non-empty list, after `imported`). It is written only while the canvas has tours of its own; a canvas without tours is written as `canvas-state/1`, byte for byte as before, also after its last tour is removed (its `done` stays). The reader takes both and refuses `tours` in `/1` and `/2` without tours. A reader that knows only `/1` refuses a `/2` file openly. Tour steps are checked for shape and for blocks of the project, not for lines.

**Rules:**
- **Inline canvases** in `project.json` are the starting state. A canvas file with the same id replaces that canvas entirely. `project.json` is never rewritten for an existing project; a project made by `project.create` (with `"set": "new"`, an empty project) gets a minimal one.
- **Validation.** Every file is checked when it is read. A placement of a block the project does not have is an error, never dropped. A project with a damaged file is reported and left untouched, and the others open.
- **One command is one atomic step, and the answer of its id is inside it.**
  - A canvas change rewrites its canvas file: a temp file, fsync, rename, then a flush of the folder.
  - `project.create` builds the whole folder under a temp name and renames it into place.
  - A refusal goes to the project's `.store.json`, or to the root one when there is no such project.
  - So a retry after a restart gets the same answer and never applies twice.
- **A failed write is a visible `storage` refusal.** If a step may have half-landed (the rename succeeded but the flush failed), the store reads the disk again before the next command. A change that was written is never overwritten.
- **Crash leftovers** are the `.tmp-*` entries. They are never read and are removed on open.
- **Files changed outside the server** (by hand, by another tool) are never overwritten. Before every write the store checks that the disk still holds the version it read or wrote. If not, it keeps the outside version and reads the folder again. The command is refused as an explicit conflict: `stale` with `current: { conflict: "external", file }`, or `conflict` for an import. Nothing is recorded, so the same id can be sent again. A canvas re-read this way gets a newer `rev`, so open pages show it.

**Imported blocks.** An agent's material (an HTML file with its local images, styles and scripts) becomes a block through the server's queue (`node core/cli.mjs import`):

```
<root>/<project>/blocks/<id>/…              the copy, relative paths kept
<root>/<project>/blocks/<id>/.import.json   canvas-import/1: { op, fp, title, entry }, the operation that made it
```

In `project.json` the block is `{ "id": "E1", "kind": "explain", "title": "…", "file": "blocks/E1/index.html" }`.

- **Paths stay inside the material.** No `..`, no absolute paths, no hidden names, no symbolic links, no two names that differ only in case. Limits: 500 files, 25 MiB.
- **The order of the steps:**
  1. the copy is written under a temp name;
  2. the project with the new block is checked by the project rules against that copy;
  3. the copy takes its place (a previous one is first set aside as `.old-<id>-…`);
  4. `project.json` is rewritten atomically;
  5. only then is the answer recorded, in the project's `.store.json` (`imports`).
- **The commit point** is `project.json` on disk naming the operation's copy (by the marker's title and entry).
  - **Before it**, a failure brings the previous copy back, on open and at once in a running server.
  - **Past it**, the blocks are not touched again. A failure there (an fsync, or the answer that cannot be stored) is answered `unrecorded`: the block is in the project, and the same operation sent again records the answer.
- **Recovery.** A retry of the same operation finds its copy by the marker and finishes the steps that are missing, with no second block. Material that the rules refuse is never published.
- **Updates.** An update keeps the id. Only a block that an import made can be replaced, never one written by hand.
- **Isolation.** The page shows an imported block in a sandboxed frame (`<iframe sandbox="allow-scripts">`), served by the server from a key-protected address with `Content-Security-Policy: sandbox`. Its scripts run in an opaque origin, with no cookie and no access to the page or the API.

## The model (what the core works from)

`--out` writes `model.json`, format `canvas-model/1`: `review`, `sources` (absolute paths; `head`/`base` as written, `headSha`/`baseSha` as confirmed by git), `authors`, `groups`, `blocks` (normalized, each with `origin` and `ranges` or `segments`; a Diff block with `diff`, its normalized model: `status`, `origin` `git` or `frozen`, both sides with path, SHA, mode and end-of-file newline, and the hunks whose rows carry `rowId`, `base`, `head`, `text` and `change`), `links` (every link with its place in the description, and its `side` for a Diff line), `tours`, `layout`. Nothing in the model depends on the canvas, so a different presentation (a document, panels) can read the same model.
