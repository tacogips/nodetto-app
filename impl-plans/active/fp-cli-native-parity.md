# Plan: fp-cli-native-parity

- Wave 7; `dependsOn`: `["fp-cli-edit-types", "fp-cli-lint-capture"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 4.2, 5, 9 (`fp-cli-native-parity`)
- Writes: `impl-plans/active/fp-cli-native-parity.md`, `apps/cli/src/native-parity/floorplan.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Verify byte-level and behavioral parity between the Bun CLI and the release native Rust + embedded-JS `nodetto-cli` binary for `floorplan` pages across `types`, `edit`, `lint`, `export --format svg`, and `capture --theme light` / `--theme dark`.

## Non-Goals

- Do not edit Rust crate files, CLI implementation files, or existing native-parity tests; if a genuine parity discrepancy appears, stop and report it rather than weakening assertions.
- Never leave `*.test.ts` files under `target/` or `tmp/`.

## Target Files & Contracts

1. `apps/cli/src/native-parity/floorplan.test.ts` (imitate `apps/cli/src/native-parity/pcb.test.ts` and `harness.ts`):
   - Exercise both Bun CLI and `NODETTO_CLI_TEST_BINARY` on temporary working directories (cleaned up in `afterEach`/`finally`):
     - `types --kind floorplan` returns identical output listing all 10 `floorplan.*` types + `text.note`.
     - `edit` batch: `add-page` (`kind: "floorplan"`, `floorplanScale: { ratio: 100, unit: "cm", gridMm: 25 }`), `set-floorplan-scale`, add trunk wall (`ref: "trunk"`) + branch wall (`endJunctionWallId: "@trunk"`) + hosted door/window + valid room + `move` on a wall -> identical saved JSONL roundtrip.
     - `lint`: clean/empty floorplan-only doc exits `0` in both; document with violations (`wall-degenerate`, `opening-out-of-bounds`, `opening-overlap`, `room-degenerate` self-crossing bowtie, `door-narrow`) exits `1` with identical text and `--format json` output.
     - `export --format svg`: identical SVG output (including wall cuts, authored T-junction cap, and room area label; suppressed area label for self-crossing room).
     - `capture --theme light` and `capture --theme dark`: both exit `0`, produce valid non-empty PNGs with distinct light/dark backgrounds, and match between Bun and native CLI.

## Pitfalls & What Not To Do

- Always build the release binary first with `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/floorplan-cli cargo build --release -p nodetto-cli` and set `NODETTO_CLI_TEST_BINARY="$(pwd)/target/floorplan-cli/release/nodetto-cli"` (absolute path!).
- Verify the test runs with 0 skipped tests (do not allow silent skip when `NODETTO_CLI_TEST_BINARY` is unset).

## Test Cases (`apps/cli/src/native-parity/floorplan.test.ts`)

- `types --kind floorplan` -> identical Bun/native output.
- Scaled `add-page`, `set-floorplan-scale`, same-batch `@trunk` junction ref, and wall `move` -> identical persisted JSONL.
- Clean floorplan `lint` -> exit `0` in both; violation floorplan `lint` -> exit `1` and identical JSON findings.
- `export --format svg` and `capture --theme light` / `--theme dark` -> identical SVG and valid light/dark PNGs.

## Acceptance Criteria

- Release `nodetto-cli` builds cleanly and `apps/cli/src/native-parity/floorplan.test.ts` passes with >= 1 passing test and 0 skips.

## Verification

- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/floorplan-cli cargo build --release -p nodetto-cli && NODETTO_CLI_TEST_BINARY="$(pwd)/target/floorplan-cli/release/nodetto-cli" bun test apps/cli/src/native-parity/floorplan.test.ts` (must exit 0 with >= 1 pass and 0 skips).
- `bunx biome check apps/cli/src/native-parity/floorplan.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
