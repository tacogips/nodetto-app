#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/../.."
root=$(pwd -P)
[ "$(git rev-parse --show-toplevel)" = "$root" ] || { echo 'FAIL: not checkout root' >&2; exit 1; }
if [ "${1-}" != --run ]; then
  home=$(.raven/raven home)
  [ -n "$home" ] && [ -d "$home" ] && [ "$home" -ef .raven ] || { echo 'FAIL: Raven home mismatch' >&2; exit 1; }
  evidence=$(mktemp -d .raven/diagram.XXXXXXXX)
  log="$evidence/verification.log"
  printf 'Command: .raven/raven home\nExit status: 0\nRaven home: checkout .raven\nCommand: .raven/raven builds run -- bash tests/odin/verify_diagram.sh --run\n' > "$log"
  status=0
  .raven/raven builds run -- bash tests/odin/verify_diagram.sh --run >> "$log" 2>&1 || status=$?
  printf 'Raven wrapper exit status: %s\nOverall exit status: %s\nComplete log: %s\n' "$status" "$status" "$log" >> "$log"
  printf 'Diagram exit status: %s; complete log: %s\n' "$status" "$log"
  exit "$status"
fi
: "${RAVEN_RUN_DIR:?missing Raven run directory}"
: "${TMPDIR:?missing TMPDIR}"
scratch=$(mktemp -d "${TMPDIR%/}/nodetto-diagram.XXXXXXXX")
export TMPDIR="$scratch" TMP="$scratch" TEMP="$scratch"
status=0
stage() {
  printf 'Command:'; printf ' %q' "$@"; printf '\n'
  output="$RAVEN_RUN_DIR/stage.log"
  result=0
  "$@" > "$output" 2>&1 || result=$?
  cat "$output" || return 1
  printf 'Exit status: %s\n' "$result"
  [ "$result" -eq 0 ] || return "$result"
}
test_stage() {
  stage "$@" || return $?
  grep -Eq 'Finished [1-9][0-9]* tests?([[:space:]]|$)' "$RAVEN_RUN_DIR/stage.log" || { echo 'FAIL: missing positive Odin test summary'; return 1; }
}
run_suite() {
  stage mise exec -- python3 -B scripts/check_shared_geometry.py || return $?
  stage mise exec -- python3 -B tests/odin/verify_logic.py || return $?
  for mode in none speed; do
    stage mise exec -- odin build odin/cmd/nodetto "-o:$mode" "-out:$RAVEN_RUN_DIR/host-$mode" || return $?
  done
  for package in odin/viewport odin/editor odin/gekko_adapter odin/cmd/nodetto odin/cmd/nodetto/smoke tests/odin/smoke; do
    for mode in none speed; do
      name=${package//\//-}
      test_stage mise exec -- odin test "$package" "-o:$mode" "-out:$RAVEN_RUN_DIR/$name-$mode" || return $?
    done
  done
  for module in test_deadlines.py test_watchdog.py; do
    stage mise exec -- python3 -B -m unittest discover -v -s tests/odin/smoke -p "$module" || return $?
    grep -Eq 'Ran [1-9][0-9]* tests?' "$RAVEN_RUN_DIR/stage.log" && grep -qx 'OK' "$RAVEN_RUN_DIR/stage.log" || { echo "FAIL: incomplete unittest suite $module"; return 1; }
  done
  stage mise exec -- python3 -B tests/odin/verify_native.py || return $?
}
run_suite || status=$?
if [ "$status" -eq 0 ]; then rm -rf "$scratch" || status=$?; fi
printf 'Suite exit status: %s\n' "$status"
exit "$status"
