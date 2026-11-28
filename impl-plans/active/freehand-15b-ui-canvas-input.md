# freehand-15b-ui-canvas-input — Canvas Mode Propagation, FreehandInput Direct Ink Entry, Double-Click, Tool-Switch Exit, and Escape Precedence

- Wave: 3 (amended s985 round 1; parallel with `freehand-14-cli-parity-docs`) | `dependsOn`: `freehand-09-core-gesture-collab` (accepted dependencies `freehand-12-ui-views-toolbar`, `freehand-13-ui-inspector`, and `freehand-15a-ui-toolbar-pages` verified at Wave 1-2 integration reviews and promoted to `acceptedDependencies`) | Design: `design-docs/specs/design-freehand.md` (Section 6.4 steps 1, 4, 5, FH-D05, FH-D08, FH-D09)
- Owned source/tests: `packages/ui-solid/src/FreehandInput.tsx`, `packages/ui-solid/src/Canvas.tsx`, `packages/ui-solid/src/canvas/visual-units.tsx`, `packages/ui-solid/src/interaction/pointer.ts`, `packages/ui-solid/src/interaction/keyboard.ts`, `packages/ui-solid/src/freehand-ui.test.ts` (new), `packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx` (new)
- Plan file: `impl-plans/active/freehand-15b-ui-canvas-input.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Propagate `canvasMode` from `Canvas.tsx` to `visual-units.tsx` (`ShapeView`) and `FreehandInput.tsx`, upgrade `FreehandInput.tsx` to support Pen/Marker/Highlighter/Eraser on standalone strokes and inside `draw.sketch` with live canvas-mode preview, wire double-click entry + `P`/`M`/`K`/`E`/`S` tool shortcuts, enforce explicit non-ink tool-switch exit (`V` immediately moves a sketch) while preserving temporary Space pan, and enforce strict 3-tier consumed `Escape` precedence (`FH-D09`).
Non-goals: do not edit `Toolbar.tsx` or `PageList.tsx` (completed in accepted dependency `freehand-15a-ui-toolbar-pages`) or `Inspector.tsx` (completed in accepted dependency `freehand-13-ui-inspector`).

## Changes

1. `packages/ui-solid/src/Canvas.tsx` & `packages/ui-solid/src/canvas/visual-units.tsx` (`FH-P5-01`, `FH-P5-03`):
   - Compute `canvasMode = () => canvasModeFor(page()?.kind, props.canvasBackground)` (`"light" | "dark"`) and forward BOTH `canvasMode` and `activeSketchId={freehandUiState(props.editor).activeSketchId}` from `Canvas.tsx` -> `visual-units.tsx` -> `<ShapeView>` (matching `pcbHidden` at `packages/ui-solid/src/canvas/visual-units.tsx:284`), and pass `canvasMode={canvasMode()}` and `temporaryHand={interaction.temporaryHand()}` to `<FreehandInput>`.
   - **Tool-switch exit rule (`FH-D09`, `FH-P5-03`)**: use deferred tracking (`on(() => props.tool, ..., { defer: true })`) to clear `freehandUiState(props.editor).setActiveSketchId(null)` on explicit switch to `!isFreehandTool(nextTool)` while handling `releaseSpace` ordering (`packages/ui-solid/src/interaction/keyboard.ts:110-114` calls `ctx.setTemporaryHand(false)` BEFORE `options.setTool(state.toolBeforeSpace)`) — track Space-pan entry/exit (e.g. skip clearing while `interaction.temporaryHand()` is true OR when transitioning directly back from temporary `Tool.Hand` to `toolBeforeSpace`) so holding and releasing `Space` NEVER clears `activeSketchId`.
   - Mount `<FreehandInput>` when `!readOnly() && page()?.kind !== "cad3d" && (isFreehandTool(props.tool) || freehandUiState(props.editor).activeSketchId() !== null)`.
2. `packages/ui-solid/src/FreehandInput.tsx` (`FH-P5-03`; do NOT copy unconditional `stopPropagation()` from existing `FreehandInput.tsx:59,68,72,78`):
   - Accept `tool`, `canvasMode`, `temporaryHand`, and read active brush/eraser settings from `freehandUiState(props.editor)`.
   - Set `pointer-events: none` on the overlay SVG while `props.temporaryHand` is true, and ONLY call `event.stopPropagation()` on `pointerdown`/`pointermove`/`pointerup`/`pointercancel` when actively starting or owning a primary-button (`event.button === 0`, `!props.temporaryHand`) freehand/eraser gesture so middle/right-click and Space-drag panning bubble cleanly to `Canvas.tsx`.
   - On primary `pointerdown`: if `activeSketchId()` is set, pointer inside draws/erases inside `activeSketchId()`, pointer outside clears `activeSketchId(null)` (restoring `Tool.Select` outside `freehand` workspace); else if `isFreehandTool(tool)`, Pen/Marker/Highlighter starting inside a currently selected unlocked `draw.sketch` draws into it (`targetSketchId`), else draws standalone `draw.freehand`; Eraser runs `FreehandEraserGesture` across unlocked `draw.freehand` & `draw.sketch`.
   - Capture-phase `Escape` listener (Tier 1): check `gesture.active` / `gesture.cancel(): boolean` and ONLY call `event.preventDefault(); event.stopPropagation();` when an in-flight gesture was actually canceled! When idle, do NOT consume `Escape` so it falls through cleanly to `keyboard.ts` Tier 2.
   - Live SVG preview resolves `"Theme ink"` via `canvasMode` (`#f8fafc` dark / `#1d2a2e` light), honors exact active opacity (`0`, `0.38`, `1`), blend mode, pressure outline, and renders an eraser ring cursor (`eraserRadius * zoom`) for Eraser.
3. `packages/ui-solid/src/interaction/pointer.ts` & `packages/ui-solid/src/interaction/keyboard.ts` (`FH-D09`, `FH-P5-03`):
   - Double-clicking `draw.sketch` body sets `activeSketchId(hit)` and activates `Tool.Freehand` (unless already a freehand tool); double-clicking header label band edits `label` inline.
   - Add `p` (`Tool.Freehand`), `m` (`Tool.FreehandMarker`), `k` (`Tool.FreehandHighlighter`), `e` (`Tool.FreehandEraser`), `s` (`Tool.FreehandBox`) to `TOOL_KEYS` (gated by `canUseTool` & non-`cad3d`). In `TOOL_KEYS` handling, whenever a non-freehand tool key (such as `V` -> `Tool.Select`) is pressed, ALSO clear `freehandUiState(editor).setActiveSketchId(null)` immediately even if `options.tool()` is ALREADY `Tool.Select` (e.g. after entering sketch edit via Inspector `"Draw inside"`).
   - **Strict consumed `Escape` precedence (`FH-D09`)**:
     1. In-flight stroke/eraser gesture (handled in `FreehandInput` via `gesture.active` / `gesture.cancel(): boolean`) -> cancel gesture, consume `Escape` (`preventDefault`/`stopPropagation`), stay in sketch edit mode.
     2. Else if `activeSketchId() !== null` (in `keyboard.ts` `pressEscape`) -> clear `activeSketchId(null)`, keep the sketch selected, switch to `Tool.Select`, and **consume** `Escape` (do NOT fall through to group drillout or `editor.selection.clear()`!).
     3. Else -> normal `pressEscape()`.
4. `packages/ui-solid/src/freehand-ui.test.ts` & `packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx` (new):
   - Spawn `test-dom/freehand-canvas.dom.tsx` via `Bun.spawnSync` with `--conditions=browser --config=./test-dom/bunfig.toml --preload ./test-dom/setup.ts` (imitate `packages/ui-solid/src/cad-palette.test.ts:59-75` and `PageList.test.tsx`; `FH-P02`).
   - Test drawing standalone and inside `draw.sketch`, erasing inside/outside, live dark-canvas theme-ink preview + `ShapeView` dark-canvas propagation, double-click sketch entry, pressing `V` while entered then dragging moves the sketch (`FH-D09`), first `Escape` exits sketch edit keeping selection while second `Escape` clears selection, mid-swipe `Escape` cancels in-flight gesture and stays in sketch edit, temporary Space pan preserves `activeSketchId`, and `P`/`M`/`K`/`E`/`S` shortcuts (blocked on `cad3d`).

## Pitfalls

- NEVER let the first `Escape` exiting `activeSketchId` fall through into `pressEscape` (`keyboard.ts:151-162`) and deselect the sketch, and NEVER consume `Escape` in `FreehandInput` when no gesture is actually in flight (`FH-D09`, `FH-P5-03`).
- NEVER leave `<FreehandInput>` intercepting pointer drags after pressing `V` (`Tool.Select`) inside a sketch — including when `tool` was already `Tool.Select` via Inspector `"Draw inside"` (`FH-D09`, `FH-P5-03`).
- NEVER call `event.stopPropagation()` unconditionally on `FreehandInput` pointer handlers (`FreehandInput.tsx:59,68,72,78`), which would swallow middle/right-click and Space panning; pass `temporaryHand` and guard `releaseSpace` ordering (`keyboard.ts:110-114`) so Space pan preserves `activeSketchId`; do not edit `test-dom/setup.ts` or `bunfig.toml`.

## Tests (input -> expected)

- `freehand-ui.test.ts` (+ `test-dom/freehand-canvas.dom.tsx`): all interaction, dark/light canvas-mode propagation, `V`+drag move, 3-tier `Escape` precedence, Space pan, and shortcut cases above pass.
- `shortcuts.test.ts`: existing shortcut assertions continue passing.

## Acceptance criteria

- Canvas mode propagation, `FreehandInput`, double-click entry, `V` exit, Space pan, shortcuts, and strict `Escape` precedence work per Section 6.4; `freehand-ui.test.ts`, `shortcuts.test.ts`, and Biome pass.

## Verification

- `bunx biome check packages/ui-solid/src/FreehandInput.tsx packages/ui-solid/src/Canvas.tsx packages/ui-solid/src/canvas/visual-units.tsx packages/ui-solid/src/interaction/pointer.ts packages/ui-solid/src/interaction/keyboard.ts packages/ui-solid/src/freehand-ui.test.ts packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx && bun test packages/ui-solid/src/freehand-ui.test.ts packages/ui-solid/src/shortcuts.test.ts`

## Amendment 2026-11-29 (blocked-wave-scope-or-contract, round 1)

- **Decision**: Promoted already-accepted prerequisites `freehand-12-ui-views-toolbar` and `freehand-15a-ui-toolbar-pages` (plus `freehand-13-ui-inspector`) to `acceptedDependencies` in `impl-plans/active/freehand-s985-dispatch.json`, narrowing active `dependsOn` to `["freehand-09-core-gesture-collab"]` and reindexing to amended Wave 3 (parallel with `freehand-14-cli-parity-docs`). This prevents the Wave 4 `fanoutItem.dependsOn` vs `fanoutItem.acceptedPlanIds` admission conflict on already-accepted prerequisites.
- **Scope & contract**: Unchanged. `planId`, `writePaths`, `sharedPaths`, `artifactRoots`, acceptance criteria, and verification remain identical.

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.
