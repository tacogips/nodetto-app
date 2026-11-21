#!/usr/bin/env bash
# Regenerate the split keyboard example and its golden exports with the CLI.
# Run from the repository root: bash examples/keyboard/generate.sh
set -euo pipefail
cli() { bun apps/cli/src/main.ts "$@"; }
doc=examples/keyboard/split-6x3-3.jsonl
rm -f "$doc"
cli keyboard new "$doc" --switch choc-v1 --columns 6 --rows 3 --thumb 3 \
  --mirror linked --gap 40 --name Left --page-name "Split 6x3+3"
cli keyboard stagger "$doc" --column 2 --offset -0.25
cli keyboard stagger "$doc" --column 3 --offset -0.5
cli keyboard stagger "$doc" --column 4 --offset -0.25
cli keyboard set "$doc" --key layout-t0 --label Lower
cli keyboard set "$doc" --key layout-t1 --label Space
cli keyboard set "$doc" --key layout-t2 --label Raise --width 1.5
# Shift the inner thumb key half a unit outward (1080 page units = 6u at 18 mm),
# then fan it 15 degrees about its own centre.
echo '[{"op":"move","id":"layout-t2","x":1080,"y":552.5}]' | cli edit "$doc" --ops -
cli keyboard set "$doc" --key layout-t2 --rotate 15
cli keyboard matrix "$doc"
cli keyboard export "$doc" --format kle --output examples/keyboard/split-6x3-3.kle.json
cli keyboard export "$doc" --format csv --output examples/keyboard/split-6x3-3.positions.csv
cli keyboard export "$doc" --format json --output examples/keyboard/split-6x3-3.positions.json
