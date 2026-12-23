#!/bin/bash
# Build reviews and run every browser check on each: core/tools/run_checks.sh <review folder>...
# Several reviews run at once (CANVAS_JOBS, default 3); see run_checks.mjs.
exec node "$(cd "$(dirname "$0")" && pwd)/run_checks.mjs" "$@"
