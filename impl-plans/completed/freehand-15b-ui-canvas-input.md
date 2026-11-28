# freehand-15b-ui-canvas-input — Canvas Mode Propagation, FreehandInput Direct Ink Entry & Staged Eraser Preview, Double-Click, Tool-Switch Exit, and Escape Precedence

- Wave: 2 (session 987 final 3 plans) | `dependsOn`: `freehand-09-core-gesture-collab` (accepted prerequisites `freehand-12-ui-views-toolbar`, `freehand-13-ui-inspector`, and `freehand-15a-ui-toolbar-pages` landed at `438f3c8`) | Design: `design-docs/specs/design-freehand.md` (Section 6.4 steps 1, 4, 5, `FH-D05`, `FH-D08`, `FH-D09`) + Step 2/3/5 accepted clarifications `FH-S986-ERASER-CANCEL-COLLAB`, `FH-S987-CANVAS-INK-FOCUS`, `FH-S987-SPACE-TOOL-SWITCH`, `FH-S987-EMITTERS-OWNERSHIP`
- Owned source/tests: `packages/ui-solid/src/FreehandInput.tsx`, `packages/ui-solid/src/Canvas.tsx`, `packages/ui-solid/src/canvas/visual-units.tsx`, `packages/ui-solid/src/interaction/pointer.ts`, `packages/ui-solid/src/interaction/keyboard.ts`, `packages/ui-solid/src/freehand-ui.test.ts` (new), `packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx` (new), `packages/core/src/cad/emitters.test.ts`
- Plan file: `impl-plans/active/freehand-15b-ui-canvas-input.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Propagate `canvasMode` and `activeSketchId` from `Canvas.tsx` to `visual-units.tsx` (`ShapeView`) and `FreehandInput.tsx`, upgrade `FreehandInput.tsx` to support Pen/Marker/Highlighter/Eraser on standalone strokes and inside `draw.sketch` with canvas focus handoff (`FH-S987-CANVAS-INK-FOCUS`), live canvas-mode ink preview, and live staged eraser feedback (`FreehandEraserPreview` from `freehand-09-core-gesture-collab`), wire double-click sketch entry + `P`/`M`/`K`/`E`/`S` tool shortcuts, enforce explicit non-ink tool-switch exit (`V` immediately moves a sketch, and explicit toolbar tool picks during a Space hold exit sketch edit per `FH-S987-SPACE-TOOL-SWITCH`) while preserving ordinary Space-only panning, and enforce strict 3-tier consumed `Escape` precedence (`FH-D09`).

Non-goals:
- Do NOT edit `Toolbar.tsx`, `PageList.tsx`, `Inspector.tsx`, `FreehandToolbar.tsx`, `SketchView.tsx`, `FreehandView.tsx`, `ShapeView.tsx`, or `freehand-state.ts` (completed in accepted prerequisites at `438f3c8`).
- Do NOT edit `packages/ui-solid/src/test-dom/setup.ts`, `packages/ui-solid/src/test-dom/bunfig.toml`, or `design-docs/specs/design-freehand.md`.
- Do NOT add raw color literals to any UI chrome styles; use existing `--nodetto-*` CSS tokens only.

## Changes

1. `packages/ui-solid/src/Canvas.tsx` & `packages/ui-solid/src/canvas/visual-units.tsx` (`FH-P5-01`, `FH-P5-03`, `FH-S987-CANVAS-INK-FOCUS`, `FH-S987-SPACE-TOOL-SWITCH`):
   - Compute `canvasMode = () => canvasModeFor(page()?.kind, props.canvasBackground)` (`"light" | "dark"`) and forward BOTH `canvasMode` and `activeSketchId={freehandUiState(props.editor).activeSketchId}` from `Canvas.tsx` -> `visual-units.tsx` (`VisualUnitDeps` + `<ShapeView>` at `packages/ui-solid/src/canvas/visual-units.tsx:275-287`, matching `pcbHidden`).
   - Pass `tool={props.tool}`, `onToolChange={props.onToolChange}`, `canvasMode={canvasMode()}`, `temporaryHand={interaction.temporaryHand()}`, and a canvas focus handoff callback `onFocusCanvas={() => container?.focus()}` (matching `packages/ui-solid/src/interaction/pointer.ts:109`) to `<FreehandInput>` (updating `packages/ui-solid/src/Canvas.tsx:632-634`).
   - **Tool-switch exit rule (`FH-D09`, `FH-P5-03`, `FH-S987-SPACE-TOOL-SWITCH`)**: use deferred tracking (`on(() => props.tool, (nextTool, prevTool) => ..., { defer: true })`) to clear `freehandUiState(props.editor).setActiveSketchId(null)` on explicit switch to `!isFreehandTool(nextTool)`, exempting ONLY:
     1. Entry into the temporary `Tool.Hand` state caused by `holdSpace` (`nextTool === Tool.Hand && interaction.temporaryHand()`), recording the saved pre-Space tool (`prevTool`); and
     2. The genuine `releaseSpace` restore transition directly from `prevTool === Tool.Hand` back to that exact saved pre-Space tool when `releaseSpace` runs (`packages/ui-solid/src/interaction/keyboard.ts:105-115` calls `ctx.setTemporaryHand(false)` before `options.setTool(state.toolBeforeSpace)`).
     - Any explicit non-ink tool choice made WHILE Space is held (e.g. picking `Tool.Rectangle` / `geo:rect` from the toolbar while `interaction.temporaryHand()` is `true`, so `nextTool !== Tool.Hand` and `!isFreehandTool(nextTool)`) MUST immediately clear `activeSketchId(null)` and discard the pending Space-restore exemption, leaving the explicit tool active after Space release (do NOT revert explicit toolbar picks back to the pre-Space tool). Ordinary Space-only panning (`holdSpace` -> pan -> `releaseSpace`) continues to preserve `activeSketchId`.
   - Mount `<FreehandInput>` when `!readOnly() && page()?.kind !== "cad3d" && (isFreehandTool(props.tool) || freehandUiState(props.editor).activeSketchId() !== null)`.

2. `packages/ui-solid/src/FreehandInput.tsx` (`FH-P5-03`, `FH-S986-ERASER-CANCEL-COLLAB`, `FH-S987-CANVAS-INK-FOCUS`; do NOT copy unconditional `stopPropagation()` from existing `FreehandInput.tsx:59,68,72,78`):
   - Accept `editor`, `tool`, `onToolChange`, `canvasMode`, `temporaryHand`, and `onFocusCanvas`, reading active brush/eraser settings and `activeSketchId` from `freehandUiState(props.editor)`.
   - Instantiate both `FreehandGesture` (for Pen/Marker/Highlighter) and collaboration-safe staged `FreehandEraserGesture` (for `Tool.FreehandEraser`).
   - Set `pointer-events: none` on the overlay SVG while `props.temporaryHand` is true, and ONLY call `event.stopPropagation()` on `pointerdown`/`pointermove`/`pointerup`/`pointercancel` when actively claiming or owning a primary-button (`event.button === 0`, `!props.temporaryHand`) freehand/eraser gesture so middle/right-click, pan, and unowned `pointerdown` events bubble cleanly to `Canvas.tsx`.
   - **Canvas focus handoff on claimed `pointerdown` (`FH-S987-CANVAS-INK-FOCUS`)**: whenever `FreehandInput` claims a primary ink or eraser `pointerdown` (before or alongside `event.stopPropagation()`), call `props.onFocusCanvas?.()` to restore focus to the owning focusable `<div class="nodetto-canvas" tabindex="0">` (`packages/ui-solid/src/Canvas.tsx:452`, `:466-488`), matching `packages/ui-solid/src/interaction/pointer.ts:109` so subsequent idle `Escape`, `V`, and `Space` keystrokes reach the canvas keyboard handler even after clicking an Inspector or Toolbar control. Keep pan and unowned `pointerdown` events on their normal bubbling route.
   - On primary `pointerdown`:
     - If `activeSketchId()` is set: pointer inside that box claims the gesture, restores canvas focus, and draws/erases inside `activeSketchId()`; pointer outside restores canvas focus, clears `activeSketchId(null)` (and switches back to `Tool.Select` via `onToolChange` if not in `freehand` workspace).
     - Else if `isFreehandTool(tool)`: Pen/Marker/Highlighter starting inside a currently selected unlocked `draw.sketch` claims the gesture, restores canvas focus, and draws into it (`targetSketchId`), else draws standalone `draw.freehand`; Eraser restores canvas focus and runs `FreehandEraserGesture` across unlocked `draw.freehand` and `draw.sketch`.
   - Capture-phase `Escape` listener (Tier 1): check `activeGesture.active` / `activeGesture.cancel(): boolean` and ONLY call `event.preventDefault(); event.stopPropagation();` when an in-flight gesture was actually canceled (`returns true`). When idle, do NOT consume `Escape` so it routes through the focused canvas to `keyboard.ts` Tier 2/3.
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
   - Test:
     - Standalone and in-sketch drawing, staged eraser live preview + pointer-up commit + mid-swipe `Escape` discard (leaving `editor.store` and undo stack untouched), dark-canvas theme-ink preview and `ShapeView` `canvasMode` propagation, double-click sketch body vs header label editing, pressing `V` while entered then dragging moves the sketch (including when `tool` was already `Tool.Select`), first `Escape` exits sketch edit keeping selection while second `Escape` clears selection, mid-swipe `Escape` cancels in-flight gesture and stays in sketch edit, ordinary temporary Space pan preserves `activeSketchId`, and `P`/`M`/`K`/`E`/`S` shortcuts (blocked on `cad3d`).
     - **External-focus handoff regression (`FH-S987-CANVAS-INK-FOCUS`)**: start with an external control outside the canvas focused (e.g. a `<button>` sibling simulating Inspector/Toolbar), run a real primary pointer sequence (ink stroke and eraser swipe) through `FreehandInput`, assert `document.activeElement` moved to the `.nodetto-canvas` container, then dispatch `Escape` and `V` directly to `document.activeElement` (NOT synthetically targeted at the canvas) verifying active `Escape` cancels in-flight gesture, idle `Escape` exits sketch edit preserving selection, second `Escape` clears selection, and `V` releases the overlay.
     - **Explicit non-ink tool pick during Space hold regression (`FH-S987-SPACE-TOOL-SWITCH`)**: enter sketch editing with `Select` active, hold `Space`, invoke the toolbar-style `setTool(Tool.Rectangle)` (`geo:rect`) callback while Space is held, release `Space`, and assert `activeSketchId` is `null`, `FreehandInput` is unmounted, tool stays `Tool.Rectangle`, and dragging inside the sketch bounds places a normal rectangle shape.

5. `packages/core/src/cad/emitters.test.ts` (`FH-S987-EMITTERS-OWNERSHIP`, imitate existing Class B and Class E entries at `packages/core/src/cad/emitters.test.ts:158-191` per `design-docs/specs/design-cad3d.md:362-369`):
   - Classify the 4 already-landed freehand `createElement` emitters in `classifiedEmitters`:
     - `"packages/core/src/freehand/actions.ts": "B"`
     - `"packages/core/src/freehand/eraser.ts": "B"`
     - `"packages/ui-solid/src/test-dom/freehand-inspector.dom.tsx": "E"`
     - `"packages/ui-solid/src/test-dom/freehand-views.dom.tsx": "E"`
   - Also classify `"packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx": "E"` when `freehand-canvas.dom.tsx` calls `editor.createElement(...)` or emits `{ type: "createElement" }` (matching `cad-image.dom.tsx`, `cad-inspector.dom.tsx`, `cad-sketch.dom.tsx`, and `text-editor.dom.tsx` at lines 187-190).
   - Do NOT weaken or modify the AST scanner in `packages/core/src/cad/emitters.test.ts:193-249`.

## Invariants & pitfalls

- NEVER let the first `Escape` exiting `activeSketchId` fall through into `pressEscape` (`keyboard.ts:151-162`) and deselect the sketch, and NEVER consume `Escape` in `FreehandInput` when no gesture is actually in flight (`FH-D09`, `FH-P5-03`).
- NEVER leave `<FreehandInput>` intercepting pointer drags after pressing `V` (`Tool.Select`) inside a sketch — including when `tool` was already `Tool.Select` via Inspector `"Draw inside"` (`FH-D09`, `FH-P5-03`).
- NEVER call `event.stopPropagation()` unconditionally on `FreehandInput` pointer handlers (`FreehandInput.tsx:59,68,72,78`), and ALWAYS restore focus to the owning canvas (`onFocusCanvas`) when `FreehandInput` claims a primary ink/eraser `pointerdown` so keyboard shortcuts (`Escape`, `V`, `Space`) stay reachable from `document.activeElement` (`FH-S987-CANVAS-INK-FOCUS`).
- NEVER blanket-skip clearing `activeSketchId` whenever `interaction.temporaryHand()` is true: exempt ONLY entry into temporary `Tool.Hand` and its genuine `releaseSpace` restore back to the saved pre-Space tool; an explicit non-ink tool pick (such as `Tool.Rectangle`) during a Space hold MUST clear `activeSketchId` (`FH-S987-SPACE-TOOL-SWITCH`).
- Do NOT mutate `editor.store` from `FreehandInput` during eraser `pointermove`; consume `FreehandEraserPreview` from `FreehandEraserGesture` (`FH-S986-ERASER-CANCEL-COLLAB`).
- Do NOT relax or alter the AST scanning rules in `packages/core/src/cad/emitters.test.ts`; classify every freehand emitter accurately in `classifiedEmitters` (`FH-S987-EMITTERS-OWNERSHIP`).
- Do NOT edit `test-dom/setup.ts`, `bunfig.toml`, or `shortcuts.test.ts`.

## Tests (input -> expected)

- `freehand-ui.test.ts` (+ `test-dom/freehand-canvas.dom.tsx`): standalone/in-sketch drawing, staged eraser live preview + commit + mid-swipe `Escape` cancel, external-control focus -> real overlay `pointerdown`/sequence -> `document.activeElement` canvas focus + `Escape`/`V` dispatched to `document.activeElement`, dark/light `canvasMode` propagation, double-click body vs header, `V`+drag move (including when already on `Tool.Select`), 3-tier `Escape` precedence, ordinary Space pan preserving `activeSketchId`, explicit toolbar `Tool.Rectangle` pick while Space is held clearing `activeSketchId` and placing a rectangle after release, and `P`/`M`/`K`/`E`/`S` shortcuts (blocked on `cad3d`) all pass.
- `shortcuts.test.ts`: existing shortcut assertions continue passing.
- `packages/core/src/cad/emitters.test.ts`: all 7 tests pass (`every createElement emitter is classified in design section 4` passes with all landed and new freehand emitters classified as Class B / Class E).

## Acceptance criteria

- Canvas mode and `activeSketchId` propagation, `FreehandInput` (including canvas focus handoff on claimed `pointerdown`, staged eraser preview, and `active`/`cancel(): boolean` `Escape` contract), double-click entry, `V` exit, Space pan preserving `activeSketchId` while explicit non-ink picks during Space hold clear `activeSketchId`, `P`/`M`/`K`/`E`/`S` shortcuts, and strict 3-tier consumed `Escape` precedence work in both light and dark themes per Section 6.4.
- `packages/core/src/cad/emitters.test.ts` classifies the 4 already-landed freehand emitters (`actions.ts`: `B`, `eraser.ts`: `B`, `freehand-inspector.dom.tsx`: `E`, `freehand-views.dom.tsx`: `E`) plus `freehand-canvas.dom.tsx`: `E` (when it emits `createElement`) without relaxing AST scanning rules.
- `freehand-ui.test.ts`, `shortcuts.test.ts`, `packages/core/src/cad/emitters.test.ts`, and Biome pass with zero regressions.

## Verification

- `bunx biome check packages/ui-solid/src/FreehandInput.tsx packages/ui-solid/src/Canvas.tsx packages/ui-solid/src/canvas/visual-units.tsx packages/ui-solid/src/interaction/pointer.ts packages/ui-solid/src/interaction/keyboard.ts packages/ui-solid/src/freehand-ui.test.ts packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx packages/core/src/cad/emitters.test.ts && bun test packages/ui-solid/src/freehand-ui.test.ts packages/ui-solid/src/shortcuts.test.ts packages/core/src/cad/emitters.test.ts`

## Progress

Implemented: canvas theme and active-sketch propagation, focus-aware ink and staged eraser input, double-click entry, non-ink tool exit, Space handling, shortcut routing, and Escape precedence. Added browser interaction coverage in both themes and the required emitter ownership entries.

Focused verification: the command in Verification exited 0 (Biome: 8 files, no issues; Bun: 22 passed, 0 failed). Complete log: `tmp/freehand-s987/freehand-15b-ui-canvas-input/verification-final-3.log`. Pre- and post-edit hashes and per-edit intentions are in `tmp/freehand-s987/freehand-15b-ui-canvas-input/`. Formal review and workspace-wide integration gates remain assigned to subsequent workflow steps.
