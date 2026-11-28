# freehand-09-core-gesture-collab — FreehandGesture Upgrade, Collaboration-Safe Staged FreehandEraserGesture, Core Re-Exports, and Collab Yjs Convergence

- Wave: 1 (session 987 final 3 plans; amended round 1) | `dependsOn`: none (accepted prerequisites `freehand-05c-eraser-planner` landed at `58e0a23` and `freehand-06-core-actions` landed at `7b486d5`) | Design: `design-docs/specs/design-freehand.md` (Sections 4.5, 5.4 step 8, 5.5 step 1, `FH-D07`, `FH-D08`, `FH-D09`) + Step 2/3 accepted clarification `FH-S986-ERASER-CANCEL-COLLAB`
- Owned source/tests: `packages/core/src/freehand-gesture.ts`, `packages/core/src/index.ts`, `packages/core/src/freehand-gesture.test.ts`, `packages/collab/src/diff.test.ts`
- Plan file: `impl-plans/active/freehand-09-core-gesture-collab.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Upgrade `FreehandGesture` with optional brush/sketch options and brush-aware opacity persistence (`FH-D08`), implement a collaboration-safe staged `FreehandEraserGesture` (`FH-S986-ERASER-CANCEL-COLLAB`) that stages incremental `planEraseSegment` edits on a private staging `Editor` for live feedback, publishes the accepted swipe as ONE undoable `editor.apply(commands)` call at `finish`, and discards staged work on `cancel()` or any external document/camera invalidation without touching the live `Editor`, `History`, or `CollabBinding`. Re-export eraser/action/gesture APIs from `packages/core/src/index.ts`, and verify two-client Yjs convergence (including Escape after an independent peer append and automatic cancellation on remote delivery) in `packages/collab/src/diff.test.ts` (`FH-D07`, `FH-S986-ERASER-CANCEL-COLLAB`).

Non-goals:
- Do NOT modify `packages/collab/src/diff.ts`, `packages/collab/src/binding.ts`, `packages/collab/src/ydoc.ts`, `packages/core/src/history.ts`, `packages/core/src/commands.ts`, or any Yjs sync protocol/server code.
- Do NOT modify `packages/core/src/freehand/eraser.ts` (completed in `freehand-05c-eraser-planner` at `58e0a23`) or `design-docs/specs/design-freehand.md`.
- Do NOT break legacy 2-argument `new FreehandGesture(editor, changed)` callers or existing `freehand-gesture.test.ts` / `diff.test.ts` assertions.

## Changes

1. `packages/core/src/freehand-gesture.ts` (imitate existing `FreehandGesture` and private staging `Editor` construction in `packages/core/src/editor.ts:176-181`):
   - Export `FreehandGestureOptions`:
     ```ts
     export interface FreehandGestureOptions {
       readonly brush: FreehandBrush;
       readonly color?: string;
       readonly width: number;
       readonly opacity: number;
       readonly blendMode?: BlendMode;
       readonly smoothing: number;
       readonly streamline: number;
       readonly targetSketchId?: ElementId;
     }
     ```
   - Upgrade `FreehandGesture(editor, changed, options?: () => FreehandGestureOptions)`:
     - Keep 2-arg construction 100% backwards compatible when `options` is omitted.
     - Expose `get active(): boolean` (`this.pointer !== null`) and change `cancel(pointer?: number): boolean` to return `true` iff an in-flight stroke was actually canceled (`false` when idle or pointer mismatches).
     - On `finish`: run `processFreehandInput` on raw points.
       - If `targetSketchId` resolves to an unlocked `draw.sketch` on the current page: map points via `sketchPageToLocal`, assign globally unique `id = newElementId()`, persist `opacity` whenever `opacity !== defaultOpacityOf(brush)` (`0.38` for `highlighter`, `1` for `pen`/`marker` so explicit `0` and `1` on highlighter always survive commit and reload, `FH-D08`), and call `appendSketchStroke(editor, targetSketchId, stroke)` keeping `targetSketchId` selected.
       - Else: create standalone `draw.freehand` with `semantic: { points, brush, smoothing, streamline }` and `visual.style` persisting `opacity` whenever `opacity !== defaultOpacityOf(brush)` (omitting `stroke` when `color` is undefined so theme-ink applies, omitting `blendMode` when `"normal"`).
   - Export collaboration-safe staged `FreehandEraserGesture` contract (for `freehand-15b-ui-canvas-input` and core callers):
     ```ts
     export interface FreehandEraserRejection {
       readonly reason: "capacity" | "has-references";
       readonly message?: string;
     }
     export interface FreehandEraserPreview {
       readonly cursor: Vec;
       readonly trail: readonly Vec[];
       readonly radius: number;
       readonly erasedCount: number;
       /** Live staged overrides for elements touched so far (Element = updated/created, null = deleted). */
       readonly stagedElements: ReadonlyMap<ElementId, Element | null>;
     }
     export interface FreehandEraserGestureOptions {
       readonly mode?: EraserMode;
       readonly radius?: number;
       readonly targetSketchId?: ElementId;
       readonly onRejection?: (rejection: FreehandEraserRejection) => void;
     }
     export class FreehandEraserGesture {
       constructor(
         editor: Editor,
         changed: (preview: FreehandEraserPreview | null) => void,
         options?: () => FreehandEraserGestureOptions,
       );
       get active(): boolean;
       start(pointer: number, point: Vec): boolean;
       move(pointer: number, point: Vec): void;
       finish(pointer: number, point: Vec): void;
       cancel(pointer?: number): boolean;
       dispose(): void;
     }
     ```
   - **Staged publication boundary (`FH-S986-ERASER-CANCEL-COLLAB`)**:
     - Subscribe `editor.subscribe(() => this.cancel())` and `editor.camera.subscribe(() => this.cancel())` (exact same pattern as `FreehandGesture`).
     - NEVER call `editor.beginBatch()`, `editor.apply(...)`, `editor.endBatch()`, or `editor.abortBatch()` during `start()` or `move()`.
     - On `start(pointer, point)`: reject (`return false`) if already active, `editor.readOnly`, `editor.store.getPage(editor.currentPageId)?.kind === "cad3d"`, or `targetSketchId` is specified but missing/locked/hidden/not on current page. Create a private isolated staging `Editor` (`new Editor({ document: this.editor.getSnapshot(), registry: this.editor.registry })` with `stagedEditor.setCurrentPage(this.editor.currentPageId)`), initialize empty `stagedCommands: Command[]`, `stagedElements` map, `trail = [point]`, run an initial stationary segment check `{ from: point, to: point, radius }` if desired (or track `hasPlanned` so a stationary click-and-release `finish` plans `{ from: point, to: point, radius }`), and emit `changed(preview)`.
     - On `move(pointer, point)`: plan `{ from: lastPoint, to: point, radius }` against the **private `stagedEditor`** via `planEraseSegment(stagedEditor, segment, { mode, targetSketchId })` (preserving target scope, locked/hidden filtering, capacity preflight, and connected-edge reference safety). Forward any `plan.rejected` to `options.onRejection` without throwing or corrupting staged state. When `plan.commands.length > 0`, apply `plan.commands` ONLY to `stagedEditor`, append `plan.commands` to `stagedCommands`, update `stagedElements` from `stagedEditor.store` for touched element IDs, increment `erasedCount`, and emit `changed(preview)` for live UI feedback.
     - On `finish(pointer, point)`: if pointer matches and active, run final segment `{ from: lastPoint, to: point, radius }` on `stagedEditor` (always running at least once for stationary click erases), capture `commands = this.stagedCommands`, call `this.cancel()` FIRST to discard staging state and clear preview (mirroring `FreehandGesture.finish` so the subsequent `apply` does not re-enter cancellation), and if `commands.length > 0`, publish the entire swipe in ONE `this.editor.apply(commands)` call (ONE undoable history step, ONE atomic `CollabBinding` Yjs transaction).
     - On `cancel(pointer?)`: if `!this.active` or pointer mismatch, return `false`; otherwise clear `pointer`, discard `stagedEditor`, `stagedCommands`, and `stagedElements`, emit `changed(null)`, and return `true` with ZERO writes to `this.editor`, `this.editor.history`, or `CollabBinding`.

2. `packages/core/src/index.ts`:
   - Re-export `freehand/eraser.ts`, `freehand/actions.ts`, `FreehandEraserGesture`, `FreehandGestureOptions`, `FreehandEraserGestureOptions`, `FreehandEraserPreview`, and `FreehandEraserRejection`.

3. `packages/core/src/freehand-gesture.test.ts`:
   - Preserve existing tests and add unit tests for:
     - `FreehandGesture` with `targetSketchId`, explicit highlighter `opacity: 0`, `0.38`, `1` persistence + reload fidelity (`FH-D08`), omitted highlighter opacity defaulting to `0.38`, `active` getter, and `cancel(): boolean` return values.
     - `FreehandEraserGesture`: live staged preview (`stagedElements`, `trail`, `erasedCount`) during `move` while `editor.getSnapshot()` and `editor.canUndo()` remain untouched before `finish`; successful multi-segment swipe publishes as ONE undoable edit restored in 1 `editor.undo()`; `cancel()` discards staged work with 0 undo steps and returns `true` when active / `false` when idle; `targetSketchId` scoping, locked/hidden skipping, and `onRejection` callback (`"capacity"` / `"has-references"`).

4. `packages/collab/src/diff.test.ts` (imitate `packages/collab/src/binding.test.ts:6-13` using `Wire`, `peer`, `elementIn`, `expectConverged` from `./binding-test-helpers.ts`):
   - Add two-client Yjs convergence regressions (`FH-D07` + `FH-S986-ERASER-CANCEL-COLLAB`):
     1. Ordinary independent `draw.sketch` stroke appends commute with unique ULIDs.
     2. Competing partial cuts on the same stroke using `SketchPoint.break` in place under the same `stroke.id` converge via LWW with unique IDs and zero doubled ink.
     3. Boundary concurrent stroke appends (`511 + 1 + 1 -> 513`) and point appends (`> 20000`) converge identically on both peers with zero silent ink loss, `validateDocument` reporting `hasErrors === false` + `sketch.capacityExceeded` warning, JSONL `serializeDocument`/`parseDocument` roundtrip succeeding, and subsequent local `appendSketchStroke` rejecting with `"capacity-exceeded"`.
     4. **Escape after an independent peer append (`FH-S986-ERASER-CANCEL-COLLAB`)**: two `CollabBinding` clients attached to a sketch with a two-point stroke; peer A starts `FreehandEraserGesture` (partial mode) and moves across the stroke (staging a four-point partial cut locally, publishing nothing); peer B independently appends a distinct two-point stroke; peer A cancels via `eraser.cancel()` (returns `true`, adds no undo step); `wire.flush()` syncs both peers -> `expectConverged(a, b, wire)` passes and BOTH editors and BOTH Yjs documents retain the original two-point stroke AND peer B's appended two-point stroke.
     5. **Cancellation on remote delivery (`FH-S986-ERASER-CANCEL-COLLAB`)**: two `CollabBinding` clients attached to a sketch with a two-point stroke; peer A starts `FreehandEraserGesture` (partial mode) and moves across the stroke (`eraser.active === true`); peer B appends a distinct two-point stroke and `wire.flush()` delivers the remote update to A while A is mid-swipe -> A's gesture cancels automatically (`eraser.active === false`), calling `eraser.finish(...)` / `eraser.cancel()` afterward is a no-op, no undo step is added on A, `expectConverged(a, b, wire)` passes, and BOTH editors and BOTH Yjs documents retain the original two-point stroke AND peer B's appended two-point stroke.

## Invariants & pitfalls

- NEVER omit `opacity: 1` or `opacity: 0` when `brush === "highlighter"` (`FH-D08`): omitting it makes the renderer fall back to `0.38`.
- NEVER use `editor.beginBatch()` / `editor.apply()` / `editor.abortBatch()` during `FreehandEraserGesture` `start()` or `move()`: live batches publish uncommitted edits to `CollabBinding` and corrupt peer ink on Escape or diverge locally on remote delivery (`FH-S986-ERASER-CANCEL-COLLAB`).
- ALWAYS call `this.cancel()` BEFORE `this.editor.apply(commands)` inside `FreehandEraserGesture.finish()` so the commit notification does not re-enter cancellation and `active` is immediately `false`.
- NEVER mutate `packages/collab/src/diff.ts`, `binding.ts`, `ydoc.ts`, `packages/core/src/history.ts`, or `commands.ts`.
- Keep all code `noUncheckedIndexedAccess`-safe and free of DOM/Node APIs.

## Tests (input -> expected)

- `freehand-gesture.test.ts`: highlighter `opacity: 1` -> persisted as `1` (both standalone and sketch); `opacity: 0` -> persisted as `0`; `opacity: 0.38` -> omitted or `0.38`; eraser `move` -> staged preview updated while live `editor` unchanged; eraser `finish` -> 1 undo restores entire swipe; eraser `cancel()` -> returns `true`, leaves document unchanged, adds 0 undo steps.
- `packages/collab/src/diff.test.ts`: all 5 two-client Yjs scenarios (independent appends, competing same-stroke partial cuts, boundary 513 strokes / >20000 points + JSONL roundtrip, Escape after independent peer append, and automatic cancellation on remote delivery) converge cleanly (`expectConverged`) with zero ink loss and zero divergence.

## Acceptance criteria

- `FreehandGesture` and collaboration-safe staged `FreehandEraserGesture` satisfy `FH-D07`, `FH-D08`, `FH-D09`, and `FH-S986-ERASER-CANCEL-COLLAB` with `packages/core/src/index.ts` re-exports in place.
- Both new two-client cancellation cases in `packages/collab/src/diff.test.ts` and the local successful-swipe 1-step undo test in `packages/core/src/freehand-gesture.test.ts` pass alongside all existing tests with zero Biome issues.

## Verification

- `bunx biome check packages/core/src/freehand-gesture.ts packages/core/src/index.ts packages/core/src/freehand-gesture.test.ts packages/collab/src/diff.test.ts && bun test packages/core/src/freehand-gesture.test.ts packages/collab/src/diff.test.ts`

## Amendment 2026-11-29 (blocked-wave-scope-or-contract, round 1)

- Decision (`FH-S987-AMEND-R1-FOCUSED-GATE`): Resolve the Wave 1 `implementation-materially-unverified` blocker on `freehand-09-core-gesture-collab`. Per `workflowInput.constraints`, workspace-wide `bun run typecheck` MUST NOT be run as part of per-plan verification and MUST NOT be listed in `authorSelfCheck.verificationGaps`: the existing legacy caller at `packages/ui-solid/src/FreehandInput.tsx:14` (`const cancel = (): void => gesture.cancel();`) is explicitly owned by Wave 2 plan `freehand-15b-ui-canvas-input`, and full workspace `bun run typecheck` runs at final integration after Wave 2 lands.
- Execution contract on retry: Prior Wave 1 edits to `packages/core/src/freehand-gesture.ts`, `packages/core/src/index.ts`, `packages/core/src/freehand-gesture.test.ts`, and `packages/collab/src/diff.test.ts` may already be present in the working tree. Fresh-read each owned file, confirm every acceptance criterion and invariant holds, run ONLY the focused verification command (`bunx biome check packages/core/src/freehand-gesture.ts packages/core/src/index.ts packages/core/src/freehand-gesture.test.ts packages/collab/src/diff.test.ts && bun test packages/core/src/freehand-gesture.test.ts packages/collab/src/diff.test.ts`), record fresh hashes and pass counts in `## Progress`, and report `authorSelfCheck.verificationGaps: []` once the focused gate passes with 0 failures.

## Progress

Implementation complete pending formal review and integration. Gesture and isolated staged eraser APIs, exports, local undo and opacity tests, and five two-client collaboration cases are implemented. Fresh-read and post-edit hashes, per-edit intentions, and verification logs are recorded under `tmp/freehand-s987/freehand-09-core-gesture-collab/`. The focused Biome gate passed and the Bun gate passed 37 tests with zero failures; complete final logs are recorded there. Repository-wide typecheck is an integration gate; an initial run reported the downstream `FreehandInput.tsx` boolean callback adaptation, owned by plan 15b. Formal review, integration, and final completion records remain downstream.

Round-1 retry: the focused gate passed with 37 tests and zero failures; Biome checked four files without issues. The complete log is `tmp/freehand-s987/freehand-09-core-gesture-collab/verification-retry-final.log`, and fresh SHA-256 source hashes are in `tmp/freehand-s987/freehand-09-core-gesture-collab/source-hashes-retry.txt`. The implementation acceptance criteria are satisfied; formal reviews and integration remain downstream.
