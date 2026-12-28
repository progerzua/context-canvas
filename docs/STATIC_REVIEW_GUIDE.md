# Share one HTML review

Run from the repository root after the [quick start](../README.md#quick-start). See [Agent Hub](../examples/agent-hub/review.json) for a frozen review. For a new Git-backed review, run `npm run fixture` once and copy [demo-a](../examples/demo-a/review.json) into your own review folder. Copy its explanation and SVG as well, or replace them. Keep a single writer for the final JSON. The [format reference](FORMAT.md) lists all accepted fields.

1. Set a unique stable review ID. Use the actual target of the pull request. For a stacked change, compare against the intended lower change rather than the bottom of the stack. Confirm the diff against the PR. Pin full base and head commit IDs and set the repository path relative to the review folder.
2. Inspect the complete diff including deletions. To show what changed, use a Diff block (`"format": "canvas-review/1.1"`): `{"id":"D1","kind":"diff","path":"svc/jobs.py"}` reads `git diff` of the pinned base and head, with `select` to keep the hunks you discuss and `context` for the lines around them. Use frozen `hunks` instead when there is no repository. Show unchanged files or longer surrounding code with code blocks, picked by original line numbers.
3. Give each explanation a question, a concrete example and a reference to evidence. Use a local HTML fragment with `<img src="../img/flow.svg" alt="Request path">` for diagrams. Keep SVG self-contained. Use HTML tables for tabular data. The small Markdown renderer does not implement pipe tables.
4. Link a comment to both implementation and test via `refs` or inline `[[C1:8-9|rounding]]`. A Diff line names its side: `[[D1:base:121|the removed check]]` and `[[D1:head:121|the new call]]` are two targets. Declare its author. State which findings were reproduced, inferred from code or remain uncertain.
5. Arrange overview rows, code columns and related comments near their targets. Write a short tour with a title, focus and caption at each step. Use one idea per step. Static tours use `focus`, unlike server-authored collection tours.
6. Replace the path below, validate and build. Fix warnings about remote assets. The optional layout check needs Chrome. Inspect the overview and the most crowded parts of the map.

```sh
review=./examples/agent-hub
node core/build.mjs "$review" --check
node core/build.mjs "$review"
node core/tools/look.mjs "$review"
```

Copy only `out/index.html` into an empty folder and check offline. Verify diagrams, exact line links (both sides of each Diff link), split and readable layout. Blocks open locked; use the lock button next to the modes to move them while you check the layout. Check tour links against build output. Review embedded content for private paths, code, secrets and personal notes. Give the user the absolute path, coverage gaps and verification results.
