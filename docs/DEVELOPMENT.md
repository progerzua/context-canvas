# Development demos

These four examples isolate features for development and regression testing. For everyday use, start with the [standalone review or local Workspace](../README.md#quick-start).

Run commands from the repository root after `npm ci`. Run `npm run fixture` once per clean copy. Open generated files directly in a browser. The `open` command below is for macOS.

## Static workspace demo (projects and canvases)

```bash
node core/workspace.mjs examples/workspace/workspace.json   # → examples/workspace/out/index.html
open examples/workspace/out/index.html
```

The format is in [FORMAT.md](FORMAT.md#workspace-projects-and-canvases--canvas-workspace1). The browser check `node core/tools/cdp_workspace.mjs examples/workspace/out/index.html` covers switching projects and canvases, and returning to the same canvas, zoom and position after a switch and after a reload.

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

An arrow appears when both its ends are on the canvas. On this page the projects, canvases and placements are kept in this browser. The [local server](../README.md#local-server-projects-on-disk) keeps them in files. The format is in [FORMAT.md](FORMAT.md). The browser check is `core/tools/cdp_projects.mjs`.

## Tiling demo

After fixture setup run `examples/tiling/build.sh` and open the generated file `examples/tiling/out/index.html`. Split a pane to see an overview and a detail of the same canvas. Pane layout and cameras are local to the browser. This demo uses LocalStore in memory. The local server has its own GUI for disk-backed projects.

## Two views of one canvas

Run `examples/dual-views/build.sh` after the fixture setup and open the generated file `examples/dual-views/out/index.html`. Follow a link from the explanation on the left to code on the right. The two panes share placements and pins, with separate cameras and navigation histories. This demo keeps project edits in memory until reload.
