#!/bin/bash
# Build the dual-pane Independent Views demo into examples/dual-views/out (gitignored).
cd "$(dirname "$0")/../.." && node core/dual-views.mjs examples/project-shop/project.json --canvas overview --left money/E1 --right money/C1 --out examples/dual-views/out
