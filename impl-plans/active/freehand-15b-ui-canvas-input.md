# freehand-15b-ui-canvas-input — Canvas Mode Propagation, FreehandInput Direct Ink Entry & Staged Eraser Preview, Double-Click, Tool-Switch Exit, and Escape Precedence

- Wave: 3 (session 986 final 4 plans; parallel with `freehand-14-cli-parity-docs`) | `dependsOn`: `freehand-09-core-gesture-collab` (accepted prerequisites `freehand-12-ui-views-toolbar`, `freehand-13-ui-inspector`, and `freehand-15a-ui-toolbar-pages` landed at `438f3c8`) | Design: `design-docs/specs/design-freehand.md` (Section 6.4 steps 1, 4, 5, `FH-D05`, `FH-D08`, `FH-D09`) + Step 2/3 accepted clarification `FH-S986-ERASER-CANCEL-COLLAB`
- Owned source/tests: `packages/ui-solid/src/FreehandInput.tsx`, `packages/ui-solid/src/Canvas.tsx`, `packages/ui-solid/src/canvas/visual-units.tsx`, `packages/ui-solid/src/interaction/pointer.ts`, `packages/ui-solid/src/interaction/keyboard.ts`, `packages/ui-solid/src/freehand-ui.test.ts` (new), `packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx` (new)
- Plan file: `impl-plans/active/freehand-15b-ui-canvas-input.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Propagate `canvasMode` and `activeSketchId` from `Canvas.tsx` to `visual-units.tsx` (`ShapeView`) and `FreehandInput.tsx`, upgrade `FreehandInput.tsx` to support Pen/Marker/Highlighter/Eraser on standalone strokes and inside `draw.sketch` with live canvas-mode ink preview and live staged eraser feedback (`FreehandEraserPreview` from `freehand-09-core-gesture-collab`), wire double-click sketch entry + `P`/`M`/`K`/`E`/`S` tool shortcuts, enforce explicit non-ink tool-switch exit (`V` immediately moves a sketch) while preserving temporary Space pan, and enforce strict 3-tier consumed `Escape` precedence (`FH-D09`).

Non-goals:
- Do NOT edit `Toolbar.tsx`, `PageList.tsx`, `Inspector.tsx`, `FreehandToolbar.tsx`, `SketchView.tsx`, `FreehandView.tsx`, `ShapeView.tsx`, or `freehand-state.ts` (completed in accepted prerequisites at `438f3c8`).
- Do NOT edit `packages/ui-solid/src/test-dom/setup.ts`, `packages/ui-solid/src/test-dom/bunfig.toml`, or `design-docs/specs/design-freehand.md`.
- Do NOT add raw color literals to any UI chrome styles; use existing `--nodetto-*` CSS tokens only.

## Changes

1. `packages/ui-solid/src/Canvas.tsx` & `packages/ui-solid/src/canvas/visual-units.tsx` (`FH-P5-01`, `FH-P5-03`):
   - Compute `canvasMode = () => canvasModeFor(page()?.kind, props.canvasBackground)` (`"light" | "dark"`) and forward BOTH `canvasMode` and `activeSketchId={freehandUiState(props.editor).activeSketchId}` from `Canvas.tsx` -> `visual-units.tsx` (`VisualUnitDeps` + `<ShapeView>` at `packages/ui-solid/src/canvas/visual-units.tsx:275-287`, matching `pcbHidden`).
   - Pass `tool={props.tool}`, `onToolChange={props.onToolChange}`, `canvasMode={canvasMode()}`, and `temporaryHand={interaction.temporaryHand()}` to `<FreehandInput>` (updating `packages/ui-solid/src/Canvas.tsx:632-634`).
   - **Tool-switch exit rule (`FH-D09`, `FH-P5-03`)**: use deferred tracking (`on(() => props.tool, ..., { defer: true })`) to clear `freehandUiState(props.editor).setActiveSketchId(null)` on explicit switch to `!isFreehandTool(nextTool)` while handling `releaseSpace` ordering (`packages/ui-solid/src/interaction/keyboard.ts:110-114` calls `ctx.setTemporaryHand(false)` BEFORE `options.setTool(state.toolBeforeSpace)`) — track Space-pan entry/exit (skip clearing while `interaction.temporaryHand()` is true OR when transitioning directly back from temporary `Tool.Hand` to `toolBeforeSpace`) so holding and releasing `Space` NEVER clears `activeSketchId`.
   - Mount `<FreehandInput>` when `!readOnly() && page()?.kind !== "cad3d" && (isFreehandTool(props.tool) || freehandUiState(props.editor).activeSketchId() !== null)`.

2. `packages/ui-solid/src/FreehandInput.tsx` (`FH-P5-03`, `FH-S986-ERASER-CANCEL-COLLAB`; do NOT copy unconditional `stopPropagation()` from existing `FreehandInput.tsx:59,68,72,78`):
   - Accept `editor`, `tool`, `onToolChange`, `canvasMode`, and `temporaryHand`, reading active brush/eraser settings and `activeSketchId` from `freehandUiState(props.editor)`.
   - Instantiate both `FreehandGesture` (for Pen/Marker/Highlighter) and collaboration-safe staged `FreehandEraserGesture` (for `Tool.FreehandEraser`).
   - Set `pointer-events: none` on the overlay SVG while `props.temporaryHand` is true, and ONLY call `event.stopPropagation()` on `pointerdown`/`pointermove`/`pointerup`/`pointercancel` when actively starting or owning a primary-button (`event.button === 0`, `!props.temporaryHand`) freehand/eraser gesture so middle/right-click and Space-drag panning bubble cleanly to `Canvas.tsx`.
   - On primary `pointerdown`:
     - If `activeSketchId()` is set: pointer inside that box draws/erases inside `activeSketchId()`; pointer outside clears `activeSketchId(null)` (and switches back to `Tool.Select` via `onToolChange` if not in `freehand` workspace).
     - Else if `isFreehandTool(tool)`: Pen/Marker/Highlighter starting inside a currently selected unlocked `draw.sketch` draws into it (`targetSketchId`), else draws standalone `draw.freehand`; Eraser runs `FreehandEraserGesture` across unlocked `draw.freehand` and `draw.sketch`.
   - Capture-phase `Escape` listener (Tier 1): check `activeGesture.active` / `activeGesture.cancel(): boolean` and ONLY call `event.preventDefault(); event.stopPropagation();` when an in-flight gesture was actually canceled (`returns true`). When idle, do NOT consume `Escape` so it falls through cleanly to `keyboard.ts` Tier 2.
   - Live SVG preview:
     - For Pen/Marker/Highlighter: resolves `"Theme ink"` via `canvasMode` (`var(--nodetto-canvas-crop-line, #f8fafc)` dark / `var(--nodetto-ink, #1d2a2e)` light), honors exact active opacity (`0`, `0.38`, `1`), blend mode, and pressure outline.
     - For Eraser: consumes `FreehandEraserPreview` from `FreehandEraserGesture` to render the eraser ring cursor (`radius * zoom`), swipe trail, and live staged visual feedback for affected `stagedElements` (e.g. subtle highlight/dimming mask over staged removals/cuts without mutating `editor.store` before pointer-up).

3. `packages/ui-solid/src/interaction/pointer.ts` & `packages/ui-solid/src/interaction/keyboard.ts` (`FH-D09`, `FH-P5-03`):
   - In `pointer.ts` (`onDoubleClick`, around lines 513-521): when double-clicking an unlocked `draw.sketch`, unrotate `point` around `boxCenter(box)` by `-(element.visual.rotation ?? 0)`; if `semantic.label` is non-empty and local `y <= SKETCH_HEADER_HEIGHT`, invoke `options.onEditRequest?.(hit, "title")` to edit `label` inline; otherwise set `freehandUiState(editor).setActiveSketchId(hit)` and switch tool to `Tool.Freehand` (unless `isFreehandTool(options.tool())` is already true).
   - In `keyboard.ts`:
     - Add `p: Tool.Freehand`, `m: Tool.FreehandMarker`, `k: Tool.FreehandHighlighter`, `e: Tool.FreehandEraser`, `s: Tool.FreehandBox` to `TOOL_KEYS` (gated by `canUseTool` and non-`cad3d` `isShapeEntryEnabled`).
     - In `TOOL_KEYS` handling, whenever a non-freehand tool key (such as `v` -> `Tool.Select`) is pressed, ALSO clear `freehandUiState(editor).setActiveSketchId(null)` immediately even if `options.tool()` is ALREADY `Tool.Select` (e.g. after entering sketch edit via Inspector `"Draw inside"`).
     - **Strict consumed `Escape` precedence (`FH-D09`)**:
       1. Tier 1 (in `FreehandInput.tsx`): in-flight stroke/eraser gesture -> `cancel()` returns `true`, consume `Escape` (`preventDefault`/`stopPropagation`), stay in sketch edit mode.
       2. Tier 2 (in `keyboard.ts` `pressEscape`, before group-drillout / `editor.selection.clear()`): if `freehandUiState(editor).activeSketchId() !== null` -> clear `setActiveSketchId(null)`, keep the sketch selected, switch tool to `Tool.Select`, and return immediately without falling through to group drillout or deselection.
       3. Tier 3: normal `pressEscape()` runs on the next `Escape` (or outside sketch editing).

4. `packages/ui-solid/src/freehand-ui.test.ts` & `packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx` (new):
   - Spawn `test-dom/freehand-canvas.dom.tsx` via `Bun.spawnSync` with `--conditions=browser --config=./test-dom/bunfig.toml --preload ./test-dom/setup.ts` (imitate `packages/ui-solid/src/cad-palette.test.ts:59-75` and `PageList.test.tsx`; `FH-P02`).
   - Test standalone and in-sketch drawing, staged eraser live preview + pointer-up commit + mid-swipe Escape discard (leaving `editor.store` and undo stack untouched), dark-canvas theme-ink preview and `ShapeView` `canvasMode` propagation, double-click sketch body vs header label editing, pressing `V` while entered then dragging moves the sketch (including when `tool` was already `Tool.Select`), first `Escape` exits sketch edit keeping selection while second `Escape` clears selection, mid-swipe `Escape` cancels in-flight gesture and stays in sketch edit, temporary Space pan preserves `activeSketchId`, and `P`/`M`/`K`/`E`/`S` shortcuts (blocked on `cad3d`).

## Invariants & pitfalls

- NEVER let the first `Escape` exiting `activeSketchId` fall through into `pressEscape` (`keyboard.ts:151-162`) and deselect the sketch, and NEVER consume `Escape` in `FreehandInput` when no gesture is actually in flight (`FH-D09`, `FH-P5-03`).
- NEVER leave `<FreehandInput>` intercepting pointer drags after pressing `V` (`Tool.Select`) inside a sketch — including when `tool` was already `Tool.Select` via Inspector `"Draw inside"` (`FH-D09`, `FH-P5-03`).
- NEVER call `event.stopPropagation()` unconditionally on `FreehandInput` pointer handlers (`FreehandInput.tsx:59,68,72,78`), which would swallow middle/right-click and Space panning; pass `temporaryHand` and guard `releaseSpace` ordering (`keyboard.ts:110-114`) so Space pan preserves `activeSketchId`.
- Do NOT mutate `editor.store` from `FreehandInput` during eraser `pointermove`; consume `FreehandEraserPreview` from `FreehandEraserGesture` (`FH-S986-ERASER-CANCEL-COLLAB`).
- Do NOT edit `test-dom/setup.ts`, `bunfig.toml`, or `shortcuts.test.ts`.

## Tests (input -> expected)

- `freehand-ui.test.ts` (+ `test-dom/freehand-canvas.dom.tsx`): standalone/in-sketch drawing, staged eraser live preview + commit + mid-swipe Escape cancel, dark/light `canvasMode` propagation, double-click body vs header, `V`+drag move, 3-tier `Escape` precedence, Space pan preserving `activeSketchId`, and `P`/`M`/`K`/`E`/`S` shortcuts (blocked on `cad3d`) all pass.
- `shortcuts.test.ts`: existing shortcut assertions continue passing.

## Acceptance criteria

- Canvas mode and `activeSketchId` propagation, `FreehandInput` (including staged eraser preview and `active`/`cancel(): boolean` Escape contract), double-click entry, `V` exit, Space pan, shortcuts, and strict 3-tier `Escape` precedence work in both light and dark themes per Section 6.4.
- `freehand-ui.test.ts`, `shortcuts.test.ts`, and Biome pass with zero regressions.

## Verification

- `bunx biome check packages/ui-solid/src/FreehandInput.tsx packages/ui-solid/src/Canvas.tsx packages/ui-solid/src/canvas/visual-units.tsx packages/ui-solid/src/interaction/pointer.ts packages/ui-solid/src/interaction/keyboard.ts packages/ui-solid/src/freehand-ui.test.ts packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx && bun test packages/ui-solid/src/freehand-ui.test.ts packages/ui-solid/src/shortcuts.test.ts`

## Progress

Pending (session 986). Before editing, record fresh-read `git hash-object` for each owned file; after editing, record post-edit hashes, verification command, exit status, and pass/fail counts.
