# Static renderer integration

Pin a release tag and verify the renderer ZIP against its published checksum. Unzip it into a dedicated directory. Only Node.js 20+ is required for the bundled CLI. Git sources also need Git and a local repository with the referenced objects. There is no install step, package lookup or browser requirement to build a report.

## Reporter workflow

1. Prepare a trusted review folder with `review.json`, local explanations and images. Preserve the original reviewers' findings, test evidence and uncertainty. Keep private projects and reports local.
2. Validate the JSON structure against the bundled `canvas-review-1.schema.json` using a Draft 2020-12 validator if available. Resolve references locally. The schema is self-contained. Use the same release for the renderer and schema.
3. Run both commands below. Check process exit status. Review warnings on stderr, including remote images. Use a fresh output directory per build. After success serve only the finished `index.html`.

```sh
node canvas-build.mjs ./review --check --lang en
node canvas-build.mjs ./review --out ./out --lang en
```

Input may be the folder or the JSON file. Paths in the description resolve from that folder. Without `--out` the output is `out/` inside it. Exit 0 means success, 1 indicates a failed build or validation, 2 indicates a missing input or invalid language. Treat every nonzero exit as failure. The CLI writes a human-readable summary. Do not parse its wording as a protocol. Check mode writes no output. A full build also generates a legacy split shortcut and a model file that may contain absolute paths.

`--lang uk` is the default. `--lang en` selects English static controls. Author-provided text, diagrams and tour captions stay in their original language. Choose a language at build time. The local Workspace is a separate application.

## Review format

Use `"format": "canvas-review/1"` even when the renderer release changes. The optional top-level `$schema` string is an editor hint. The builder never fetches it. Omit that field for compatibility with beta.2. The schema describes canonical inputs, while the loader still accepts some older forms. Always run `--check` to verify files, Git revisions, link targets, displayed lines and layout constraints. See [format and examples](https://github.com/progerzua/context-canvas/blob/main/docs/FORMAT.md).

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

Generated HTML embeds the selected source lines. It survives deletion of the original branch. Rebuilding later still requires input files and Git objects unless you preserve frozen segments and assets.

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

In this opaque HTTP origin Split mounts two views in one document. Layout and pins are shared in memory and reset on reload. The first pane owns the tour hash. Reloading the report itself uses its current URL. If the parent recreates the iframe, its supplied src determines the starting step. The renderer does not send step changes to the parent. Keep each report version at a stable URL and let the reader choose when to open a newer version. Click inside the frame for keyboard navigation. External links display a selectable URL. When automatic pin copying fails, select the text and copy manually.

The sandbox controls the browser only. A trusted builder still reads local files and runs Git. Restrict its filesystem access and check inputs before building. The review accepts raw HTML. This profile allows inline scripts and cannot guarantee isolation of arbitrary hostile content or prevent all document navigation. Protect host APIs independently. Avoid injecting the report directly into an application DOM.

To reproduce the Chromium compatibility test from a source checkout, build the supplied Agent Hub example and run `node core/tools/cdp_sandbox.mjs examples/agent-hub/out/index.html`. The test covers the declared profile on loopback, including direct navigation. It does not certify other host policies or browser engines.
