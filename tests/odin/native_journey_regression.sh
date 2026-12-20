#!/bin/sh
# Acceptance reproducer: the first native journey must have an entry point and verifier.
set -eu
test -d odin/cmd/nodetto || { printf '%s\n' 'FAIL: native editor entry point missing'; exit 1; }
rg -q '^\[tasks\."?verify:diagram"?\]' mise.toml || { printf '%s\n' 'FAIL: verify:diagram task missing'; exit 1; }
mise run verify:diagram
