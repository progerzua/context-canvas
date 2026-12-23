#!/bin/bash
# Build the tiling-manager demo into examples/tiling/out (gitignored).
cd "$(dirname "$0")/../.." && node core/tiling-demo.mjs examples/project-shop/project.json examples/project-content/project.json --out examples/tiling/out
