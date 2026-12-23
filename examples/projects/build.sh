#!/bin/bash
# Build the example projects start page into examples/projects/out (gitignored).
cd "$(dirname "$0")/../.." && node core/projects.mjs examples/project-shop/project.json examples/project-layout/project.json examples/project-content/project.json --out examples/projects/out --id demo --title "Проєкти · демо"
