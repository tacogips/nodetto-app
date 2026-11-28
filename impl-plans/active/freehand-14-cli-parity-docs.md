# freehand-14-cli-parity-docs — Native CLI Parity Test and Freehand User Documentation

- Wave: 3 (session 986 final 4 plans; parallel with `freehand-15b-ui-canvas-input`) | `dependsOn`: `freehand-09-core-gesture-collab` (waits until `packages/core/src` is frozen before `apps/cli/native/build.rs` bundles it; accepted prerequisites `freehand-02-io-jsonl` and `freehand-11-cli-commands` landed at `7b486d5`) | Design: `design-docs/specs/design-freehand.md` (Sections 7 step 3, 8, 9 Slice 8)
- Owned source/tests: `apps/cli/src/native-parity/freehand.test.ts` (new), `docs/freehand.md` (new), `README.md`
- Plan file: `impl-plans/active/freehand-14-cli-parity-docs.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Verify byte/stdout/stderr/exit-code/RGBA parity between the Bun CLI and the native Rust CLI (`nodetto-cli`, Boa embedded engine + `resvg`) for freehand pages, upgraded `draw.freehand`, and `draw.sketch` across light and dark themes, and document the feature in `docs/freehand.md` and `README.md`.

Non-goals:
- Do NOT modify Rust crate source unless a real parity bug appears (report via scope amendment if needed).
- Do NOT add server, auth, secret, or deployment documentation.
- Do NOT skip any native parity test.
- Do NOT edit `design-docs/specs/design-freehand.md`.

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
   - Document:
     - Freehand mode (`pageKind: "freehand"` and `mode: "freehand"` on any non-`cad3d` page).
     - Drawing tools (Pen, Marker, Highlighter, Eraser whole-stroke and split modes, brush presets, keyboard shortcuts `P`/`M`/`K`/`E`/`S`/`V`/`Esc`).
     - Multi-stroke `draw.sketch` ("Freehand write") availability across all 15 non-`cad3d` modes and exclusion from `cad3d`, direct ink entry/exit, pad styles (`plain`/`ruled`/`grid`/`dots`), immutable `320x220` viewBox scaling, rotation, connectors, and inspector clear/explode/flatten/pack preflight rules.
     - IR JSONL schema reference (additive `draw.freehand` fields, `draw.sketch`, `SketchPoint.break`, `viewBoxWidth`/`viewBoxHeight >= 1`, `SCHEMA_VERSION` unchanged at `1`).
     - CLI examples (`types`, `shapes`, `draw`, `edit`, `export --theme light|dark`, `capture --theme light|dark`).
3. `README.md`:
   - Add one concise bullet in the Features section for Freehand sketching and Freehand write boxes linking to `docs/freehand.md`.

## Invariants & pitfalls

- ALWAYS build the native CLI binary first with `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/freehand-14 cargo build --release -p nodetto-cli` and run tests with `NODETTO_CLI_TEST_BINARY=target/freehand-14/release/nodetto-cli` so `nativeTest` executes every case (zero skipped tests).
- Never leave temporary `*.test.ts` files under `target/` or `tmp/`.
- Keep `docs/freehand.md` and `README.md` English-only and emoji-free per `AGENTS.md`.
- Keep all native-parity test fixtures clean in temporary directories (`mkdtempSync` + `rmSync` in `finally`).

## Tests (input -> expected) in `apps/cli/src/native-parity/freehand.test.ts`

- Every CLI subcommand listed above -> Bun CLI and Native CLI match on exit code, stdout, stderr, JSONL/SVG bytes, and PNG RGBA buffers (0 skipped, all pass).

## Acceptance criteria

- Native CLI builds cleanly with `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/freehand-14 cargo build --release -p nodetto-cli`, and `apps/cli/src/native-parity/freehand.test.ts` runs all cases against `NODETTO_CLI_TEST_BINARY=target/freehand-14/release/nodetto-cli` with 0 skips and 0 failures.
- `docs/freehand.md` documents freehand mode, tools, freehand-write shape (including availability across all non-3D modes and exclusion on `cad3d`), IR schema, and CLI usage, and `README.md` mentions the feature and links to `docs/freehand.md` without emojis.
- Biome passes on `apps/cli/src/native-parity/freehand.test.ts`.

## Verification

- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/freehand-14 cargo build --release -p nodetto-cli && bunx biome check apps/cli/src/native-parity/freehand.test.ts && NODETTO_CLI_TEST_BINARY=target/freehand-14/release/nodetto-cli bun test apps/cli/src/native-parity/freehand.test.ts`

## Progress

Pending (session 986). Before editing, record fresh-read `git hash-object` for `README.md`; after editing, record post-edit hashes for all owned files, verification command, exit status, and pass/fail counts.
