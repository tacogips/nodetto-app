# freehand-14-cli-parity-docs — Native CLI Parity Test and Freehand User Documentation

- Wave: 1 (session 987 final 3 plans; parallel with `freehand-09-core-gesture-collab`) | `dependsOn`: none (accepted prerequisites `freehand-02-io-jsonl` and `freehand-11-cli-commands` landed at `7b486d5`; `freehand-15b-ui-canvas-input` remains in Wave 2 depending on `freehand-09-core-gesture-collab`) | Design: `design-docs/specs/design-freehand.md` (Sections 7 step 3, 8, 9 Slice 8) + Step 2/3/5 accepted clarifications `FH-S987-WAVE1-CLI-READ`, `FH-S987-PARITY-CONNECT-ID`, `FH-S987-PARITY-RANDOM-INDEX`, `FH-S987-PARITY-BINARY-CWD`
- Owned source/tests: `apps/cli/src/native-parity/freehand.test.ts` (new), `docs/freehand.md` (new), `README.md`
- Plan file: `impl-plans/active/freehand-14-cli-parity-docs.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Verify byte/stdout/stderr/exit-code/RGBA parity between the Bun CLI and the native Rust CLI (`nodetto-cli`, Boa embedded engine + `resvg`) for freehand pages, upgraded `draw.freehand`, and `draw.sketch` across light and dark themes, and document the feature in `docs/freehand.md` and `README.md`.

Wave 1 execution & verification ordering (`FH-S987-WAVE1-CLI-READ`):
- Author `apps/cli/src/native-parity/freehand.test.ts`, `docs/freehand.md`, and `README.md` in Wave 1 in parallel with `freehand-09-core-gesture-collab` (disjoint `writePaths`, zero plan-level `dependsOn` edge).
- Because `apps/cli/native/build.rs` invokes `apps/cli/scripts/build-engine.ts` importing `@nodetto/core` (`packages/core/src/index.ts`), pin the native CLI build (`CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/freehand-14 cargo build --release -p nodetto-cli`) and Bun vs. native parity verification (`NODETTO_CLI_TEST_BINARY=target/freehand-14/release/nodetto-cli bun test apps/cli/src/native-parity/freehand.test.ts`) to one stable shared-core revision by scheduling that verification AFTER `freehand-09-core-gesture-collab` finishes writing its `packages/core/src` files (`packages/core/src/freehand-gesture.ts`, `packages/core/src/index.ts`). Retain the isolated `CARGO_TARGET_DIR=target/freehand-14` and final integration rebuild (`mise run test-cli`).

Non-goals:
- Do NOT modify Rust crate source unless a real parity bug appears (report via scope amendment if needed).
- Do NOT modify CLI production ID generation, RNG, or fractional ordering (`apps/cli/src/edit/apply-batch.ts`, `apps/cli/src/edit/operations/add.ts`, `apps/cli/src/edit/operations/connect.ts`, `packages/core/src/fractional.ts`) or shared parity harness (`apps/cli/src/native-parity/harness.ts`).
- Do NOT add server, auth, secret, or deployment documentation.
- Do NOT skip any native parity test.
- Do NOT edit `design-docs/specs/design-freehand.md`.

## Changes

1. `apps/cli/src/native-parity/freehand.test.ts` (new; imitate `apps/cli/src/native-parity/connect-routing.test.ts:62-68` for process spawning and `apps/cli/src/native-parity/drawing.test.ts` for CLI assertions, plus `apps/cli/src/native-parity/harness.ts`):
   - Use `compare`, `compareFile`, `binary`, `cliEntry`, `nativeTest`, and `decodeRgbaPng` from `./harness.ts`, plus `isFractionalKey` and `compareFractional` from `@nodetto/core`, `parseDocument` from `@nodetto/io`, and `join`/`resolve` from `node:path`.
   - **Relative binary path safety (`FH-S987-PARITY-BINARY-CWD`)**: `NODETTO_CLI_TEST_BINARY=target/freehand-14/release/nodetto-cli` is repository-relative and `apps/cli/src/native-parity/harness.ts:6,21,43` spawns `binary!` without calling `path.resolve()`. Therefore, ALWAYS pass absolute `join(dir, ...)` file paths in CLI args and OMIT `cwd` on every `compare()` and `compareFile()` call (do NOT copy `drawing.test.ts`'s temp-`cwd` argument), and call `resolve(binary!)` before any direct `Bun.spawnSync` invocation that specifies a temp `cwd`. Keep `apps/cli/src/native-parity/harness.ts` untouched.
   - Cover exact deterministic Bun vs. Native CLI parity (`compare` / `compareFile`: identical exit code, stdout, stderr, and output file bytes) for strictly deterministic commands, fixtures, reports, and artifacts:
     - `types --kind freehand`, `types draw.sketch`, `shapes freehand`
     - Deterministic `edit` operations that generate no random element indices: creating a `freehand` page with an explicit `id` and explicit page `order` (`apps/cli/src/edit/operations/pages.ts:70-86,124`), switching a non-`cad3d` page (e.g. `pcb`) to `mode: "freehand"`, resizing and rotating pre-seeded `draw.freehand` / `draw.sketch` elements (preserving their existing `index` keys verbatim), and rejecting `draw.sketch` on a `cad3d` page
     - `validate`, `format --check`, `inspect --format json`
     - `export --format svg --theme light`, `export --format svg --theme dark`, `export --format png`
     - `capture --theme light` and `capture --theme dark` (verifying non-blank light vs. dark rendered RGBA pixels).
   - Cover `edit` `add` parity with generated fractional element indices (`FH-S987-PARITY-RANDOM-INDEX`; `apps/cli/src/edit/apply-batch.ts:87` uses default `Math.random` so `add` generates a random fractional `index` per newly created element):
     - Supply fixed explicit page `id` + explicit page `order`, fixed explicit element IDs, and fixed explicit nested `SketchStroke.id` values when adding pen/marker/highlighter `draw.freehand` and multi-stroke `draw.sketch` elements (plus an existing pre-seeded element to verify unchanged keys).
     - Assert exact raw stdout, normalized stderr, and exit code `0` parity between Bun CLI and Native CLI.
     - Independently on each engine's parsed document, verify every newly added element's `index` satisfies `isFractionalKey`, assert the expected strict relative stacking order via `compareFractional` (each added element ordered strictly after the preceding one and after pre-seeded elements), and assert pre-existing elements' `index` keys remain unchanged.
     - Map ONLY the verified newly generated `index` fields on those known added element IDs to stable fixture tokens (leaving every other field, page `order`, nested stroke, and pre-existing `index` untouched) and assert exact equality of the remaining persisted JSONL/document content.
   - Cover a separate successful `connect` parity fixture (`FH-S987-PARITY-CONNECT-ID`, `FH-S987-PARITY-RANDOM-INDEX`, following `apps/cli/src/native-parity/connect-routing.test.ts:60-113` because `apps/cli/src/edit/operations/connect.ts` generates both a fresh connector `id` and a fresh fractional `index` per process):
     - Start from a deterministic saved seed document with fixed page `id`/`order`, `draw.sketch`, and target node IDs (and fixed pre-existing `index` keys), and run the same `edit` `connect` operation against Bun CLI and Native CLI on independent document copies.
     - Assert exit code `0` on both engines, identical normalized stderr, exact expected connector count (`1` new `edge.generic`), valid unique generated connector IDs in both documents and JSON reports, valid `isFractionalKey(connector.index)` ordered strictly after the pre-existing elements via `compareFractional`, unchanged `index` keys on all pre-existing elements, and exact expected connector `type`, endpoint references (`from`/`to`), and persisted geometry.
     - Map ONLY the single independently generated connector identity (in both JSON stdout report and persisted JSONL document) and the single verified generated connector `index` (at that connector record) to the same deterministic fixture tokens (e.g. `<generated-connector-id>`, `<generated-connector-index>`) and assert exact equality on all remaining deterministic report fields and persisted document contents (no broad output normalization).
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

- ALWAYS run the native CLI build (`CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/freehand-14 cargo build --release -p nodetto-cli`) and parity test execution (`NODETTO_CLI_TEST_BINARY=target/freehand-14/release/nodetto-cli bun test apps/cli/src/native-parity/freehand.test.ts`) AFTER `freehand-09-core-gesture-collab` finishes writing its `packages/core/src` files so both engines read one settled shared-core revision (`FH-S987-WAVE1-CLI-READ`), with zero skipped tests.
- NEVER pass a temp `cwd` to `compare()` or `compareFile()` and NEVER spawn raw `binary!` with a temp `cwd`: `NODETTO_CLI_TEST_BINARY=target/freehand-14/release/nodetto-cli` is repo-relative and `apps/cli/src/native-parity/harness.ts` does not call `resolve(binary)`. Pass absolute `join(dir, ...)` paths in CLI args with `cwd` omitted (matching `connect-routing.test.ts:62-68`), and call `resolve(binary!)` before any direct `Bun.spawnSync` that passes `cwd` (`FH-S987-PARITY-BINARY-CWD`). Do NOT edit `apps/cli/src/native-parity/harness.ts`.
- Keep exact raw stdout/stderr/exit-code/JSONL comparisons for all strictly deterministic fixtures, reports, and artifacts (with explicit page `order` and fixed page/element/stroke IDs). For `edit` `add` and `connect` fixtures that generate random fractional element `index` keys (and connector `id` on `connect`), validate every generated `index` with `isFractionalKey` and relative stacking order with `compareFractional`, assert pre-existing `index` keys are unchanged, and normalize ONLY those verified generated fields at their known locations before comparing all remaining JSONL/report content (`FH-S987-PARITY-CONNECT-ID`, `FH-S987-PARITY-RANDOM-INDEX`).
- Never leave temporary `*.test.ts` files under `target/` or `tmp/`.
- Keep `docs/freehand.md` and `README.md` English-only and emoji-free per `AGENTS.md`.
- Keep all native-parity test fixtures clean in temporary directories (`mkdtempSync` + `rmSync` in `finally`).

## Tests (input -> expected) in `apps/cli/src/native-parity/freehand.test.ts`

- Strictly deterministic CLI subcommands (`types`, `shapes`, explicit-`order` `add-page`, `set-page-mode`, pre-seeded `resize`/`rotate`, `cad3d` rejection, `validate`, `format --check`, `inspect --format json`, `export --format svg --theme light|dark`, `export --format png`, `capture --theme light|dark`) -> Bun CLI and Native CLI match exactly on exit code, stdout, stderr, JSONL/SVG bytes, and PNG RGBA buffers (0 skipped, all pass).
- Fixed-ID `edit` `add` fixture (pen/marker/highlighter `draw.freehand` and multi-stroke `draw.sketch` with explicit page `order` and fixed IDs) -> exact stdout/stderr/exit-code match; each newly generated element `index` passes `isFractionalKey` and expected `compareFractional` stacking order while pre-existing `index` keys stay unchanged; after mapping only the verified generated `index` fields on the newly added element IDs to stable fixture values, the remaining JSONL document matches identically.
- Separate successful `connect` fixture (`draw.sketch` -> target node from a fixed seed) -> both engines exit 0 with identical normalized stderr, expected connector count, valid unique generated connector IDs, valid `isFractionalKey(connector.index)` ordered via `compareFractional` with unchanged pre-existing keys, matching connector `type`/endpoints/geometry, and exact equality across all deterministic report and document fields after mapping only the single generated connector identity and its verified generated `index` to stable fixture tokens.

## Acceptance criteria

- Native CLI builds cleanly against one settled `packages/core/src` revision with `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/freehand-14 cargo build --release -p nodetto-cli`, and `apps/cli/src/native-parity/freehand.test.ts` runs all strictly deterministic parity cases plus the validated generated-index `add` and generated-ID/index `connect` equivalence cases against `NODETTO_CLI_TEST_BINARY=target/freehand-14/release/nodetto-cli` with 0 skips and 0 failures.
- `docs/freehand.md` documents freehand mode, tools, freehand-write shape (including availability across all non-3D modes and exclusion on `cad3d`), IR schema, and CLI usage, and `README.md` mentions the feature and links to `docs/freehand.md` without emojis.
- Biome passes on `apps/cli/src/native-parity/freehand.test.ts`.

## Verification

- Authoring (`apps/cli/src/native-parity/freehand.test.ts`, `docs/freehand.md`, `README.md`) runs in Wave 1 in parallel with `freehand-09-core-gesture-collab`; execute the native build + parity verification below once `freehand-09-core-gesture-collab` finishes writing its `packages/core/src` files (`FH-S987-WAVE1-CLI-READ`):
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/freehand-14 cargo build --release -p nodetto-cli && bunx biome check apps/cli/src/native-parity/freehand.test.ts && NODETTO_CLI_TEST_BINARY=target/freehand-14/release/nodetto-cli bun test apps/cli/src/native-parity/freehand.test.ts`

## Progress

Pending (session 987). Before editing, record fresh-read `git hash-object` for `README.md`; after editing, record post-edit hashes for all owned files, verification command, exit status, and pass/fail counts.
