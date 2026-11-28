# freehand-14-cli-parity-docs — Native CLI Parity Test and Freehand User Documentation

- Wave: 3 (amended s985 round 1; parallel with `freehand-15b-ui-canvas-input`) | `dependsOn`: `freehand-09-core-gesture-collab` (waits until `packages/core/src` is frozen before `apps/cli/native/build.rs` bundles it; accepted dependencies `freehand-02-io-jsonl` and `freehand-11-cli-commands` landed at `7b486d5`) | Design: `design-docs/specs/design-freehand.md` (Sections 7 step 3, 8, 9 Slice 8)
- Owned source/tests: `apps/cli/src/native-parity/freehand.test.ts` (new), `docs/freehand.md` (new), `README.md`
- Plan file: `impl-plans/active/freehand-14-cli-parity-docs.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Verify byte/stdout/stderr/exit-code/RGBA parity between the Bun CLI and the native Rust CLI (`nodetto-cli`, Boa embedded engine + `resvg`) for freehand pages, upgraded `draw.freehand`, and `draw.sketch` across light and dark themes, and document the feature in `docs/freehand.md` and `README.md`.
Non-goals: do not modify Rust crate source unless a real parity bug appears (report via scope amendment if needed); do not add server/auth/deployment docs; do not skip any native parity test.

## Changes

1. `apps/cli/src/native-parity/freehand.test.ts` (new; imitate `apps/cli/src/native-parity/drawing.test.ts` and `apps/cli/src/native-parity/harness.ts`):
   - Use `compare`, `compareFile`, `nativeTest`, and `decodeRgbaPng` from `./harness.ts`.
   - Cover exact Bun vs. Native CLI parity for:
     - `types --kind freehand`, `types draw.sketch`, `shapes freehand`
     - `edit`: creating a `freehand` page, switching a non-`cad3d` page (e.g. `pcb`) to `mode: "freehand"`, adding pen/marker/highlighter `draw.freehand` and multi-stroke `draw.sketch`, resizing/rotating/connecting, and rejecting `draw.sketch` on `cad3d`
     - `validate`, `format --check`, `inspect --format json`
     - `export --format svg --theme light`, `export --format svg --theme dark`, `export --format png`
     - `capture --theme light` and `capture --theme dark` (verifying non-blank light vs. dark rendered RGBA pixels).
2. `docs/freehand.md` (new; imitate `docs/bpmn.md` or `docs/capture.md` tone and structure):
   - Document: Freehand mode (`pageKind: "freehand"` and `mode: "freehand"` on any non-`cad3d` page); drawing tools (Pen, Marker, Highlighter, Eraser whole-stroke & split modes, presets, shortcuts `P`/`M`/`K`/`E`/`S`/`V`/`Esc`); multi-stroke `draw.sketch` ("Freehand write") availability in all 15 non-`cad3d` modes and exclusion from `cad3d`, direct ink entry, pad styles (`plain`/`ruled`/`grid`/`dots`), immutable `320x220` viewBox scaling, rotation, connectors, and inspector clear/explode/flatten/pack preflight rules; IR JSONL schema reference (additive `draw.freehand`, `draw.sketch`, `SketchPoint.break`, `viewBoxWidth`/`viewBoxHeight >= 1`); and CLI examples (`types`, `shapes`, `draw`, `edit`, `export --theme light|dark`, `capture --theme light|dark`).
3. `README.md`:
   - Add one concise bullet in the Features section for Freehand sketching & Freehand write boxes linking to `docs/freehand.md`.

## Pitfalls

- ALWAYS build the native CLI binary first with an isolated `CARGO_TARGET_DIR="$PWD/target/freehand-14-cli-parity-docs"` and `CARGO_TERM_QUIET=true` and pass `NODETTO_CLI_TEST_BINARY` so `nativeTest` executes every case (zero skipped tests!).
- Never leave temporary `*.test.ts` files under `target/` or `tmp/`.
- Keep `docs/freehand.md` and `README.md` emoji-free per `AGENTS.md`.

## Tests (input -> expected) in `apps/cli/src/native-parity/freehand.test.ts`

- Every CLI subcommand listed above -> Bun CLI and Native CLI match on exit code, stdout, stderr, JSONL/SVG bytes, and PNG RGBA buffers (0 skipped, all pass).

## Acceptance criteria

- Native CLI builds cleanly with `CARGO_TERM_QUIET=true`, `apps/cli/src/native-parity/freehand.test.ts` runs all cases against `NODETTO_CLI_TEST_BINARY` with 0 skips and 0 failures, `docs/freehand.md` exists and covers every required topic, and `README.md` links to it.

## Verification

- `env CARGO_TERM_QUIET=true CARGO_TARGET_DIR="$PWD/target/freehand-14-cli-parity-docs" cargo build --release -p nodetto-cli && bunx biome check apps/cli/src/native-parity/freehand.test.ts && NODETTO_CLI_TEST_BINARY="$PWD/target/freehand-14-cli-parity-docs/release/nodetto-cli" bun test apps/cli/src/native-parity/freehand.test.ts`

## Amendment 2026-11-29 (blocked-wave-scope-or-contract, round 1)

- **Decision**: Reindexed from Wave 5 to amended Wave 3 (parallel with `freehand-15b-ui-canvas-input`) after promoting the 5 accepted Wave 1-3 s985 plans to `acceptedDependencies` in `impl-plans/active/freehand-s985-dispatch.json`. Active `dependsOn` remains `["freehand-09-core-gesture-collab"]`; `planId`, `writePaths`, `sharedPaths`, `artifactRoots`, acceptance criteria, and verification are unchanged.

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.
