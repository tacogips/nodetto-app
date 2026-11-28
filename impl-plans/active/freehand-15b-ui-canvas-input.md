# freehand-15b-ui-canvas-input — Canvas Mode Propagation, FreehandInput Direct Ink Entry, Double-Click, Tool-Switch Exit, and Escape Precedence

- Wave: 7 | `dependsOn`: `freehand-12-ui-views-toolbar` | Design: `design-docs/specs/design-freehand.md` (Section 6.4 steps 1, 4, 5, FH-D05, FH-D08, FH-D09)
- Owned source/tests: `packages/ui-solid/src/FreehandInput.tsx`, `packages/ui-solid/src/Canvas.tsx`, `packages/ui-solid/src/canvas/visual-units.tsx`, `packages/ui-solid/src/interaction/pointer.ts`, `packages/ui-solid/src/interaction/keyboard.ts`, `packages/ui-solid/src/freehand-ui.test.ts` (new), `packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx` (new)
- Plan file: `impl-plans/active/freehand-15b-ui-canvas-input.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Propagate `canvasMode` from `Canvas.tsx` to `visual-units.tsx` (`ShapeView`) and `FreehandInput.tsx`, upgrade `FreehandInput.tsx` to support Pen/Marker/Highlighter/Eraser on standalone strokes and inside `draw.sketch` with live canvas-mode preview, wire double-click entry + `P`/`M`/`K`/`E`/`S` tool shortcuts, enforce explicit non-ink tool-switch exit (`V` immediately moves a sketch) while preserving temporary Space pan, and enforce strict 3-tier consumed `Escape` precedence (`FH-D09`).
Non-goals: do not edit `Toolbar.tsx` or `PageList.tsx` (owned in parallel by Wave 7 `freehand-15a-ui-toolbar-pages`) or `Inspector.tsx` (owned by `freehand-13-ui-inspector`).

## Changes

1. `packages/ui-solid/src/Canvas.tsx` & `packages/ui-solid/src/canvas/visual-units.tsx`:
   - Compute `canvasMode = () => canvasModeFor(page()?.kind, props.canvasBackground)` (`"light" | "dark"`) and pass `canvasMode={canvasMode()}` to `visual-units.tsx` -> `<ShapeView>` and to `<FreehandInput>`.
   - **Tool-switch exit rule (`FH-D09`)**: whenever `props.tool` changes explicitly to `!isFreehandTool(nextTool)` AND NOT temporary Space-held `Tool.Hand` panning, clear `freehandUiState(props.editor).setActiveSketchId(null)` immediately.
   - Mount `<FreehandInput>` when `!readOnly() && page()?.kind !== "cad3d" && (isFreehandTool(props.tool) || freehandUiState(props.editor).activeSketchId() !== null)`.
2. `packages/ui-solid/src/FreehandInput.tsx` (imitate existing `FreehandGesture` wiring):
   - Accept `tool`, `canvasMode`, and active brush/eraser settings from `freehandUiState(props.editor)`.
   - On primary `pointerdown`: if `activeSketchId()` is set, pointer inside draws/erases inside `activeSketchId()`, pointer outside clears `activeSketchId(null)` (restoring `Tool.Select` outside `freehand` workspace); else if `isFreehandTool(tool)`, Pen/Marker/Highlighter starting inside a currently selected unlocked `draw.sketch` draws into it (`targetSketchId`), else draws standalone `draw.freehand`; Eraser runs `FreehandEraserGesture` across unlocked `draw.freehand` & `draw.sketch`. Middle/right button or held `Space` pans instead of drawing.
   - Live SVG preview resolves `"Theme ink"` via `canvasMode` (`#f8fafc` dark / `#1d2a2e` light), honors exact active opacity (`0`, `0.38`, `1`), blend mode, pressure outline, and renders an eraser ring cursor (`eraserRadius * zoom`) for Eraser.
3. `packages/ui-solid/src/interaction/pointer.ts` & `packages/ui-solid/src/interaction/keyboard.ts` (`FH-D09`):
   - Double-clicking `draw.sketch` body sets `activeSketchId(hit)` and activates `Tool.Freehand` (unless already a freehand tool); double-clicking header label band edits `label` inline.
   - Add `p` (`Tool.Freehand`), `m` (`Tool.FreehandMarker`), `k` (`Tool.FreehandHighlighter`), `e` (`Tool.FreehandEraser`), `s` (`Tool.FreehandBox`) to `TOOL_KEYS` (gated by `canUseTool` & non-`cad3d`).
   - **Strict consumed `Escape` precedence (`FH-D09`)**:
     1. In-flight stroke/eraser gesture -> cancel gesture (`gesture.cancel()`), consume `Escape` (`preventDefault`/`stopPropagation`), stay in sketch edit mode.
     2. Else if `activeSketchId() !== null` -> clear `activeSketchId(null)`, keep the sketch selected, switch to `Tool.Select`, and **consume** `Escape` (do NOT fall through to `pressEscape` deselect!).
     3. Else -> normal `pressEscape()`.
4. `packages/ui-solid/src/freehand-ui.test.ts` & `packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx` (new):
   - Spawn `test-dom/freehand-canvas.dom.tsx` via `Bun.spawnSync` with `--conditions=browser --config=./test-dom/bunfig.toml --preload ./test-dom/setup.ts` (imitate `packages/ui-solid/src/cad-palette.test.ts:59-75` and `PageList.test.tsx`; `FH-P02`).
   - Test drawing standalone and inside `draw.sketch`, erasing inside/outside, live dark-canvas theme-ink preview + `ShapeView` dark-canvas propagation, double-click sketch entry, pressing `V` while entered then dragging moves the sketch (`FH-D09`), first `Escape` exits sketch edit keeping selection while second `Escape` clears selection, mid-swipe `Escape` cancels in-flight gesture and stays in sketch edit, temporary Space pan preserves `activeSketchId`, and `P`/`M`/`K`/`E`/`S` shortcuts (blocked on `cad3d`).

## Pitfalls

- NEVER let the first `Escape` exiting `activeSketchId` fall through into `pressEscape` (`keyboard.ts:151-162`) and deselect the sketch (`FH-D09`).
- NEVER leave `<FreehandInput>` intercepting pointer drags after pressing `V` (`Tool.Select`) inside a sketch (`FH-D09`).
- Preserve temporary Space panning without clearing `activeSketchId`; do not edit `test-dom/setup.ts` or `bunfig.toml`.

## Tests (input -> expected)

- `freehand-ui.test.ts` (+ `test-dom/freehand-canvas.dom.tsx`): all interaction, dark/light canvas-mode propagation, `V`+drag move, 3-tier `Escape` precedence, Space pan, and shortcut cases above pass.
- `shortcuts.test.ts`: existing shortcut assertions continue passing.

## Acceptance criteria

- Canvas mode propagation, `FreehandInput`, double-click entry, `V` exit, Space pan, shortcuts, and strict `Escape` precedence work per Section 6.4; `freehand-ui.test.ts`, `shortcuts.test.ts`, and Biome pass.

## Verification

- `bunx biome check packages/ui-solid/src/FreehandInput.tsx packages/ui-solid/src/Canvas.tsx packages/ui-solid/src/canvas/visual-units.tsx packages/ui-solid/src/interaction/pointer.ts packages/ui-solid/src/interaction/keyboard.ts packages/ui-solid/src/freehand-ui.test.ts packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx && bun test packages/ui-solid/src/freehand-ui.test.ts packages/ui-solid/src/shortcuts.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.
