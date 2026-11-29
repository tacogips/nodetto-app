# freehand-conformance

- planId: `freehand-conformance`
- planPath: `impl-plans/active/freehand-conformance.md`
- progressPath: `impl-plans/progress/freehand-conformance.md`
- evidenceDir: `tmp/fv-freehand-s990/freehand-conformance`
- wave: 3
- dependsOn: `freehand-vectors-audit`
- Design: `design-docs/specs/design-formal-verification.md` Sections 3 (B9, B10), 4, 5 (D8), 7, 10.1
- writePaths: `packages/core/src/freehand/eraser.ts`, `packages/core/src/freehand/eraser.test.ts`, `packages/core/src/freehand/freehand.formal.test.ts`, `impl-plans/active/freehand-conformance.md`, `impl-plans/progress/freehand-conformance.md`, `tmp/fv-freehand-s990/freehand-conformance`, `target`, `tmp/cad3d`, `formal/.lake`
- sharedPaths: none
- artifactRoots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent and context

Fix finding D8 in `packages/core/src/freehand/eraser.ts` by extracting `joinSketchPointRuns`, add its regression test in `packages/core/src/freehand/eraser.test.ts`, and create `packages/core/src/freehand/freehand.formal.test.ts` to verify all real TypeScript implementations against `formal/vectors/freehand.json`. Imitate `packages/core/src/cad/enclosure.formal.test.ts` and `packages/core/src/freehand/eraser.test.ts:planEraseSegment`. Runs in parallel with `freehand-proofs` (strictly disjoint `writePaths`).

## Non-goals

- Do not edit `packages/core/src/index.ts`, `packages/ir/*`, `packages/core/src/shapes/sketch.ts`, `formal/*`, or `docs/formal.md`.
- Do not relax or delete any existing test in `packages/core/src/freehand/eraser.test.ts`.
- Do not run workspace-wide `bun run typecheck`, `bun run lint`, `mise run verify`, or ad-hoc `tsc --noUncheckedIndexedAccess` over `packages/ui-solid`/`apps/desktop`.

## Changes (file-level)

Read `packages/core/src/freehand/eraser.ts`, `packages/core/src/freehand/eraser.test.ts`, and `formal/vectors/freehand.json` fresh and record pre/post `git hash-object` in the progress log.

1. `packages/core/src/freehand/eraser.ts`:
   - Extract `export function joinSketchPointRuns(runs: readonly (readonly SketchPoint[])[]): SketchPoint[]` (named export only) using `stripBreak` and checking `joined.length === 0` (instead of `i === 0`) so empty leading runs never attach `break: true` to the first emitted point.
   - Replace the inline join loop in `planSketchElement` (lines 1533-1548) with a call to `joinSketchPointRuns(survivingRuns)`.
2. `packages/core/src/freehand/eraser.test.ts`:
   - Add D8 regression test: `joinSketchPointRuns([[], [{ x: 1, y: 2, break: true }, { x: 3, y: 4, break: true }]])` emits no leading or interior `break`, and multi-run joining with empty sub-runs marks `break: true` only on the first point of subsequent non-empty runs.
3. `packages/core/src/freehand/freehand.formal.test.ts` (new; strict typing, no `any`, safe for `noUncheckedIndexedAccess`):
   - Load `formal/vectors/freehand.json` via `readFileSync` relative to `import.meta.url` (or `import.meta.dir`) and validate vector shapes with typed guards. Assert `cases.length >= 200` and each of the 7 function groups has `>= 20` cases.
   - `pageModeOf`: call real `pageModeOf({ kind, mode: mode ?? undefined })`; assert `(res ?? null) === out.ok`.
   - `pageAccepts`: assert `getElementTypeDefinition("draw.sketch")?.category !== "resource"` and `getElementTypeDefinition("draw.freehand")?.category !== "resource"` (B9); call real `pageAcceptsElementType(kind, type)`.
   - `strokePointRuns`: construct `SketchPoint[]` (`y = 0`), call real `strokePointRuns`, project to `p.x`, compare with `out.ok`.
   - `joinRuns`: call real `joinSketchPointRuns` on clean inputs and dirty inputs (with `break: true` on every point to verify `stripBreak`), assert exact `{ payload: p.x, break: p.break === true }` match, and assert `strokePointRuns` round-trips back on non-empty-runs cases.
   - `phasePreservedDashOffset`: assert B10 single-call preconditions (`scale === 1024`, `|oldOffsetScaled| < 2^53`, `|sStartScaled| < 2^53`, `0 < cycleScaled <= 2^52`, `|oldOffsetScaled + sStartScaled| < 2^53`), call real `phasePreservedDashOffset(oldOffsetScaled / scale, sStartScaled / scale, cycleScaled / scale) * scale`, and compare via `Object.is(actual, out.ok)` (enforcing `+0`, never `-0`).
   - `decideSketchErase`: build a real `draw.sketch` element in a fresh `Editor` (using `editor.store.loadDocument(...)` when `currentTotal > MAX_SKETCH_POINTS`) realizing exact `(splitMode, changed, currentTotal, nextTotal, erased)`: filler stroke at `y = 10` plus 2-point target stroke(s) at `y = 80` (middle cut for `+2`, end trim for `0`, full cover for `-2`, `erased` strokes for whole-stroke mode, miss at `y = 200` for `!changed`). Call real `planEraseSegment(editor, segment, { mode: splitMode ? "partial" : "stroke", targetSketchId })` and assert `commands.length`, `erasedCount`, `rejected ?? null`, and resulting total point count on accepted plans.
   - `decideFreehandErase`: build a real `draw.freehand` element in a fresh `Editor` (plus attached `edge.generic` when `hasCascadingReferrers`; load via `editor.store.loadDocument(...)` when `maxRunPoints > MAX_PATH_POINTS`) whose strictly ordered monotonically increasing `x`-interval comb/polyline geometry produces the exact `survivingRuns` (`0..5`) and `maxRunPoints` under real `splitRunByEraser`. Call real `planEraseSegment` and verify all 5 assertions in design Section 7: counts/rejection, `deleteElements` targeting `[strokeId]`, `updateInPlace` targeting `strokeId` with 0 `createElement` and world-space points matching run 0 within `1e-6` while keeping `edge.generic` intact after `editor.apply`, `splitKeepOriginal` slot-by-slot IDs (`strokeId` on slot 0, distinct fresh IDs on slots `1..K-1`) and world-space points/box matching `splitRunByEraser` runs `0..K-1` within `1e-6`, and atomic `rejected`/`noop` (`commands.length === 0`, `erasedCount === 0`).

## Invariants and pitfalls

- Use `editor.store.loadDocument(...)` for legacy over-capacity test setups (`> 20000` points) because `editor.createElement` validates `MAX_SKETCH_POINTS`/`MAX_PATH_POINTS`.
- Keep all test assertions in ONE `bun test` process (`bun test packages/core/src/freehand/freehand.formal.test.ts packages/core/src/freehand/eraser.test.ts`).
- Ensure `freehand.formal.test.ts` passes Biome and strict `noUncheckedIndexedAccess` indexing (guard array lookups before dereferencing). Leave no `*.test.ts` under `target/` or `tmp/`.

## Acceptance criteria

- `packages/core/src/freehand/eraser.ts` exports `joinSketchPointRuns` using `joined.length === 0`, called by `planSketchElement`.
- `bun test packages/core/src/freehand/freehand.formal.test.ts packages/core/src/freehand/eraser.test.ts` passes with 0 failures and 0 skips.
- `bunx biome check packages/core/src/freehand/eraser.ts packages/core/src/freehand/eraser.test.ts packages/core/src/freehand/freehand.formal.test.ts` exits 0.

## Verification (each must exit 0)

1. `mkdir -p tmp/fv-freehand-s990/freehand-conformance`
2. `bun test packages/core/src/freehand/freehand.formal.test.ts packages/core/src/freehand/eraser.test.ts > tmp/fv-freehand-s990/freehand-conformance/test.log 2>&1`
3. `bunx biome check packages/core/src/freehand/eraser.ts packages/core/src/freehand/eraser.test.ts packages/core/src/freehand/freehand.formal.test.ts > tmp/fv-freehand-s990/freehand-conformance/biome.log 2>&1`

## Progress log

Record pre/post `git hash-object` for each edited file, verification exit codes, test counts, and full log paths under `tmp/fv-freehand-s990/freehand-conformance/` in `impl-plans/progress/freehand-conformance.md`. Update `## Implementation status` below when finished.

## Implementation status

Implementation complete: D8 extraction and regression and all seven vector groups are covered, including real editor erase fixtures. Focused tests, Biome, and focused strict typecheck pass. Formal review and integration remain downstream.
