# Static renderer integration

Pin a release tag and verify the renderer ZIP against its published checksum. Unzip it into a dedicated directory. Only Node.js 20+ is required for the bundled CLI. Git sources (code, and Diff blocks read from Git) also need Git and a local repository with the referenced objects. There is no install step, package lookup or browser requirement to build a report.

The ZIP holds `canvas-build.mjs`, both review schemas (`canvas-review-1.schema.json`, `canvas-review-1.1.schema.json`), this guide, the project `LICENSE` and the full license of every bundled package (`LICENSE-diff.txt`, BSD-3-Clause; `LICENSE-prismjs.txt`, MIT). Keep the license files with any copy you distribute.

## Reporter workflow

1. Prepare a trusted review folder with `review.json`, local explanations and images. Preserve the original reviewers' findings, test evidence and uncertainty. Keep private projects and reports local.
2. Validate the JSON structure with a Draft 2020-12 validator if available, against the bundled schema of the document's `format`: `canvas-review-1.schema.json` for `canvas-review/1`, `canvas-review-1.1.schema.json` for `canvas-review/1.1`. Choose by `format`, never by `$schema`. Each schema is self-contained; nothing is fetched. Use the same release for the renderer and the schemas.
3. Run both commands below. Check process exit status. Review warnings on stderr, including remote images. Use a fresh output directory per build. After success serve only the finished `index.html`.

```sh
node canvas-build.mjs ./review --check --lang en
node canvas-build.mjs ./review --out ./out --lang en
```

Input may be the folder or the JSON file. Paths in the description resolve from that folder. Without `--out` the output is `out/` inside it. Exit 0 means success, 1 indicates a failed build or validation, 2 indicates a missing input or invalid language. Treat every nonzero exit as failure. The CLI writes a human-readable summary. Do not parse its wording as a protocol. Check mode writes no output. A full build also generates a legacy split shortcut and a model file that may contain absolute paths.

`--lang uk` is the default. `--lang en` selects English static controls. Author-provided text, diagrams and tour captions stay in their original language. Choose a language at build time. The local Workspace is a separate application.

## Review format

Two versions of the description are read: `canvas-review/1` and its minor extension `canvas-review/1.1`.

- **Keep writing `canvas-review/1`** when you need nothing new: every renderer since beta.2 reads it, and beta.4 reads it unchanged.
- **Write `canvas-review/1.1`** for Diff blocks (frozen hunks or a Git pair), side addresses such as `D1:base:121`, or an explicit `lang` beyond `py`, `md` and `text`. A 1.1 description needs renderer **0.1.0-beta.4** or later; older renderers refuse it as an unknown version. Moving is one change: the `format` string.
- **Decide what you can send by the document's `format` and the renderer version you pinned**, not by the CLI's text. A Diff block or a side address in a `/1` document fails with exit 1 and a hint to use 1.1; an unknown version fails naming the versions the renderer reads.

The optional top-level `$schema` string is an editor hint. The builder never fetches it. Omit that field for compatibility with beta.2. The schemas describe canonical inputs, while the loader still accepts some older forms. Always run `--check` to verify files, Git revisions, link targets, displayed lines and layout constraints. See [format and examples](https://github.com/progerzua/context-canvas/blob/main/docs/FORMAT.md).

```json
{
  "format": "canvas-review/1",
  "id": "job-review",
  "blocks": [
    {"id":"E1","kind":"explain","title":"Queue","html":"<p>See [[T1:1|test output]].</p>"},
    {"id":"T1","kind":"text","content":"One task completed."}
  ],
  "tours":[{"id":"overview","title":"Overview","steps":[{"title":"Queue","focus":["E1"],"caption":"Follow the evidence."}]}]
}
```

A change of one file, with a comment pointing at both sides (`canvas-review/1.1`, frozen hunks, no Git needed):

```json
{
  "format": "canvas-review/1.1",
  "id": "job-change",
  "authors": {"reviewer": "Reviewer"},
  "blocks": [
    {"id":"D1","kind":"diff","base":{"path":"svc/jobs.py"},"head":{"path":"svc/jobs.py"},
     "hunks":[{"baseStart":121,"baseLines":1,"headStart":121,"headLines":1,
               "rows":[{"base":121,"head":null,"text":"    if not user.can_run(job): raise PermissionError(job.id)"},
                       {"base":null,"head":121,"text":"    job.start()"}]}]},
    {"id":"Q1","kind":"comment","author":"reviewer","html":"<p>The check [[D1:base:121|was here]]; now the job [[D1:head:121|starts at once]].</p>"}
  ]
}
```

The same change from a Git source: the builder resolves `base` and `head` once to full commits and reads `git diff` of that pair (`paths` instead of `path` for a rename, `context` for the lines around each change, `select` to keep the hunks you discuss).

```json
{
  "format": "canvas-review/1.1",
  "id": "job-change-git",
  "sources": {"main": {"repo": "../service", "base": "main", "head": "feature/start-jobs"}},
  "authors": {"reviewer": "Reviewer"},
  "blocks": [
    {"id":"D1","kind":"diff","path":"svc/jobs.py","context":3,"select":[{"side":"base","from":121,"to":121}]},
    {"id":"Q1","kind":"comment","author":"reviewer","html":"<p>The check [[D1:base:121|was here]]; now the job [[D1:head:121|starts at once]].</p>"}
  ]
}
```

Frozen hunks are shown as given and marked so; Git hunks name both commits.

Generated HTML embeds the selected source lines and Diff rows. It survives deletion of the original branch. Rebuilding later still requires input files and Git objects unless you preserve frozen segments, frozen Diff hunks and assets.

## Delivery

Pin the renderer ZIP to an exact tag and verify SHA-256 against a trusted digest stored in your configuration before extraction. Keep each version in its own directory. Build English and Ukrainian reports in separate output folders. Keep the corresponding review.json privately with each report. Use ordinary comment blocks for findings, with severity in badge, the reviewer in author and typed locations in refs. Put the decision, evidence, disagreements and fix commits in the body. These fields are prose until structured findings are available.

## Embedding a report

Serve the report as UTF-8 HTML from the same HTTP origin as the parent. In the integration test the parent embeds it as follows.

```html
<iframe src="/canvas/demo/main/index.html#tour=overview&step=1"
        sandbox="allow-scripts" referrerpolicy="no-referrer" allow="fullscreen"></iframe>
```

Use these response headers on the report itself, including when opened directly.

```http
Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Cache-Control: no-store
```

The report opens with blocks locked against accidental dragging; the reader unlocks them with the lock button next to the modes. In this opaque HTTP origin Split mounts two views in one document. Layout and pins are shared in memory and reset on reload. The first pane owns the tour hash. Reloading the report itself uses its current URL. If the parent recreates the iframe, its supplied src determines the starting step. The renderer does not send step changes to the parent. Keep each report version at a stable URL and let the reader choose when to open a newer version. Click inside the frame for keyboard navigation. External links display a selectable URL. When automatic pin copying fails, select the text and copy manually.

The sandbox controls the browser only. A trusted builder still reads local files and runs Git. Restrict its filesystem access and check inputs before building. The review accepts raw HTML. This profile allows inline scripts and cannot guarantee isolation of arbitrary hostile content or prevent all document navigation. Protect host APIs independently. Avoid injecting the report directly into an application DOM.

To reproduce the Chromium compatibility test from a source checkout, build the supplied Agent Hub example and run `node core/tools/cdp_sandbox.mjs examples/agent-hub/out/index.html`. The test covers the declared profile on loopback, including direct navigation. It does not certify other host policies or browser engines.
