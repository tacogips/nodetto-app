# freehand-09-core-gesture-collab — FreehandGesture Upgrade, FreehandEraserGesture, Core Re-Exports, and Collab Yjs Convergence

- Wave: 2 (amended s985 round 1) | `dependsOn`: `freehand-05c-eraser-planner` (accepted dependency `freehand-06-core-actions` landed at `7b486d5`; `freehand-05a`/`05b` promoted to `acceptedDependencies`) | Design: `design-docs/specs/design-freehand.md` (Sections 4.5, 5.4 step 8, 5.5 step 1, FH-D07, FH-D08)
- Owned source/tests: `packages/core/src/freehand-gesture.ts`, `packages/core/src/index.ts`, `packages/core/src/freehand-gesture.test.ts`, `packages/collab/src/diff.test.ts`
- Plan file: `impl-plans/active/freehand-09-core-gesture-collab.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Upgrade `FreehandGesture` with optional brush/sketch options and brush-aware opacity persistence (`FH-D08`), add `FreehandEraserGesture` with single-batch undo/cancel rollback, export eraser/action/gesture APIs from `packages/core/src/index.ts`, and verify two-client Yjs convergence (ordinary appends, competing same-stroke partial cuts, boundary capacity appends + save/reload) in `packages/collab/src/diff.test.ts` (`FH-D07`).
Non-goals: do not modify `packages/collab/src/diff.ts` or any Yjs sync protocol/server code; do not break legacy `new FreehandGesture(editor, changed)` callers.

## Changes

1. `packages/core/src/freehand-gesture.ts` (imitate existing `FreehandGesture`):
   - Export `FreehandGestureOptions` (`{ brush, color?, width, opacity, blendMode?, smoothing, streamline, targetSketchId? }`) and keep `new FreehandGesture(editor, changed)` 100% backwards compatible when the optional 3rd `options` callback is omitted.
   - On `finish`: run `processFreehandInput` on raw points.
     - If `targetSketchId` resolves to an unlocked `draw.sketch` on the current page: map points via `sketchPageToLocal`, assign globally unique `id = newElementId()`, persist `opacity` whenever `opacity !== defaultOpacityOf(brush)` (`0.38` for `highlighter`, `1` for `pen`/`marker` — so explicit `0` and `1` on highlighter always survive commit & reload, `FH-D08`), and call `appendSketchStroke(editor, targetSketchId, stroke)` keeping `targetSketchId` selected.
     - Else: create standalone `draw.freehand` with `semantic: { points, brush, smoothing, streamline }` and `visual.style` persisting `opacity` whenever `opacity !== defaultOpacityOf(brush)` (and omitting `stroke` when `color` is undefined so theme-ink applies, omitting `blendMode` when `"normal"`).
   - Export `FreehandEraserGesture(editor, changed, options)`:
     - Opens ONE `editor.beginBatch()` on `start`, applies incremental `planEraseSegment(...)` commands on `move` (skipping locked/hidden elements, surfacing any `"capacity"` or `"has-references"` notice via callback/result without throwing or corrupting the batch), commits with `editor.endBatch()` on `finish` (1-step undo), or rolls back cleanly with `editor.abortBatch()` on `cancel()`.
     - **Self-apply guard (`FH-P5-03`)**: guard the `editor.subscribe` cancellation listener with an internal `applying` boolean around `FreehandEraserGesture`'s own `editor.apply(...)` calls during `move()` so incremental erase commits do NOT trigger `cancel()`/`abortBatch()` (unlike `FreehandGesture` at `packages/core/src/freehand-gesture.ts:16`, which only applies on `finish` after canceling).
   - **Gesture-active Escape contract (`FH-P5-03`)**: expose `readonly active: boolean` on BOTH `FreehandGesture` and `FreehandEraserGesture` AND return `boolean` from `cancel(pointer?): boolean` (`true` iff an in-flight gesture was actually canceled) so Wave 4 `FreehandInput` can consume `Escape` ONLY in Tier 1 (when a gesture is genuinely in flight) without swallowing Tier 2 idle `Escape`.
2. `packages/core/src/index.ts`:
   - Re-export `freehand/eraser.ts`, `freehand/actions.ts`, `FreehandEraserGesture`, and `FreehandGestureOptions`.
3. `packages/core/src/freehand-gesture.test.ts`:
   - Add tests for `targetSketchId` drawing, explicit highlighter `opacity: 0`, `0.38`, `1` persistence + reload fidelity (`FH-D08`), omitted highlighter opacity defaulting to `0.38`, `FreehandEraserGesture` 1-step undo & `cancel()` full rollback, and unchanged legacy 2-arg `FreehandGesture`.
4. `packages/collab/src/diff.test.ts` (`FH-D07`):
   - Add two-client Yjs regression covering: (a) ordinary independent stroke appends (commute with unique ULIDs); (b) competing partial cuts on the same stroke using `SketchPoint.break` in place under the same `stroke.id` (LWW convergence, unique IDs, zero doubled ink); (c) boundary concurrent stroke appends (`511 + 1 + 1 -> 513`) and point appends (`> 20000`) converging identically on both peers with zero silent ink loss, `validateDocument` reporting `hasErrors === false` + `sketch.capacityExceeded` warning, JSONL `serializeDocument`/`parseDocument` roundtrip succeeding, and subsequent local `appendSketchStroke` rejecting with `"capacity-exceeded"`.

## Pitfalls

- NEVER omit `opacity: 1` when `brush === "highlighter"` (`FH-D08`): omitting it makes the renderer fall back to `0.38`.
- NEVER copy `FreehandGesture`'s unguarded `editor.subscribe(() => this.cancel())` (`packages/core/src/freehand-gesture.ts:16`) into `FreehandEraserGesture` without an `applying` guard (`FH-P5-03`): doing so aborts the batch on the very first incremental `editor.apply()` in `move()`.
- NEVER leave an open `editor.beginBatch()` if `FreehandEraserGesture` finishes with 0 hits or cancels mid-swipe, and ensure `active` / `cancel(): boolean` accurately report whether a gesture was in flight.
- Do NOT touch `packages/collab/src/diff.ts` or `ydoc.ts`.

## Tests (input -> expected)

- `freehand-gesture.test.ts`: highlighter `opacity: 1` -> persisted as `1` (both standalone and sketch); `opacity: 0` -> persisted as `0`; `opacity: 0.38` -> omitted or `0.38`; eraser swipe -> 1 undo restores; `cancel()` -> full rollback.
- `packages/collab/src/diff.test.ts`: all four two-client Yjs scenarios above converge cleanly and pass validation + JSONL roundtrip.

## Acceptance criteria

- All gesture, opacity persistence, core re-export, and two-client collab tests pass with zero Biome issues.

## Verification

- `bunx biome check packages/core/src/freehand-gesture.ts packages/core/src/index.ts packages/core/src/freehand-gesture.test.ts packages/collab/src/diff.test.ts && bun test packages/core/src/freehand-gesture.test.ts packages/collab/src/diff.test.ts`

## Amendment 2026-11-29 (blocked-wave-scope-or-contract, round 1)

- **Decision**: Reindexed from Wave 4 to amended Wave 2 after promoting the 5 accepted Wave 1-3 s985 plans to `acceptedDependencies` in `impl-plans/active/freehand-s985-dispatch.json`. Active `dependsOn` remains `["freehand-05c-eraser-planner"]`; `planId`, `writePaths`, `sharedPaths`, `artifactRoots`, acceptance criteria, and verification are unchanged.

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.
