#!/bin/sh
# The canonical gate includes host builds, command tests and native behavior.
set -eu
exec mise run --jobs 1 verify:diagram
