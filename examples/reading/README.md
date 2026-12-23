# examples/reading — synthetic data for Sequential View

No private data. The code comes from the shared `examples/fixture/repo` (tags v1, v2).

- `projects/p` — Project p:
  - Collection `a`: C1 (pricing.py 8–23), E1 (explanation), ns/C1, N1 (comment);
  - Collection `b`: C2, ns/C2, C1;
  - imports the review `ns`.
- `projects/q` — another Project with its own C1 (cart.py) and its own Collection `a`. The ids are the same as in p, the material is different.
- `ns/review.json` — the imported review:
  - ns/C1 and ns/C2;
  - an old tour `walk` whose step 2 is a group (ns/C1:12–13 and ns/C2:14–15) under one caption. ns/C2 is not in `a`.
- `tour-t.json` — tour `t` for Collection `a` of p:
  - `intro` C1:8–23, then `why` E1, then `risk` C1:20–23 with a different caption;
  - the same block twice gives two occurrences.

Run it from a copy, so the server writes its canvas state there and not into the repo.
- Copy `projects/` to a working folder.
- In each copied `project.json`, make `sources.main.repo` and `imports[].review` absolute: they are relative to this folder. `core/test/collection-server.test.mjs` `setup()` does the same.
- Then:

```sh
node core/cli.mjs tour "$WORK/projects" p a examples/reading/tour-t.json
node core/cli.mjs read "$WORK/projects" p a
```
