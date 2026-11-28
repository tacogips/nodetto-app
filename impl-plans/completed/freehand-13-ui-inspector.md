# freehand-13-ui-inspector — Inspector SketchSection, StrokeSection Brush/Pack Controls, and Inspector Dispatch

- Wave: 2 (continuation s985; parallel with `freehand-05b-eraser-pressure` and `freehand-15a-ui-toolbar-pages`) | `dependsOn`: `freehand-12-ui-views-toolbar` (sole writer of read dependency `packages/ui-solid/src/freehand-state.ts`; accepted dependency `freehand-06-core-actions` landed at `7b486d5`) | Design: `design-docs/specs/design-freehand.md` (Section 6.5, FH-D06, FH-D07, plus accepted Step 2 scheduling decision `FH-S985-INSPECTOR-SCHEDULE`)
- Owned source/tests: `packages/ui-solid/src/inspector/SketchSection.tsx` (new), `packages/ui-solid/src/inspector/StrokeSection.tsx`, `packages/ui-solid/src/Inspector.tsx`, `packages/ui-solid/src/inspector/sketch-section.test.ts` (new), `packages/ui-solid/src/test-dom/freehand-inspector.dom.tsx` (new)
- Shared read-only dependencies (do NOT edit): `packages/ui-solid/src/freehand-state.ts` (sole writer: Wave 1 `freehand-12-ui-views-toolbar`), `packages/core/src/freehand/actions.ts` (landed at `7b486d5`)
- Plan file: `impl-plans/active/freehand-13-ui-inspector.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Add `SketchSection.tsx` for inspecting and editing `draw.sketch` (label, pad style, stroke count + overflow capacity banner, draw-inside toggle, clear/explode/flatten actions with preflighted disable/reason feedback), upgrade `StrokeSection.tsx` for `draw.freehand` (brush preset select + preflighted `"Pack into Freehand write box"` action), and dispatch `"draw.sketch"` in `Inspector.tsx`.
Non-goals: do not duplicate `StyleSection` controls (background, border, corner radius, opacity, blend mode, and effects already work through `StyleSection`); do not edit `Toolbar.tsx`, `Canvas.tsx`, `packages/ui-solid/src/freehand-state.ts`, or `packages/core/src/index.ts`.

## Changes

1. `packages/ui-solid/src/inspector/SketchSection.tsx` (new; imitate `packages/ui-solid/src/inspector/PathSection.tsx` and `TableSheetSection.tsx`; import `clearSketchStrokes`, `convertSketchToFreehand`, `flattenSketchToPath`, `canFlattenSketchToPath` directly from `../../../core/src/freehand/actions.ts` following the cross-package source import pattern at `packages/ui-solid/src/ExportDialog.tsx:17` so Inspector does not wait on Wave 4 `freehand-09-core-gesture-collab` `packages/core/src/index.ts` re-exports):
   - `Label` text input updating `semantic.label`.
   - `Pad style` select (`Plain`, `Ruled`, `Grid`, `Dots`) updating `semantic.padStyle`.
   - Stroke summary (`N strokes`); display overflow warning banner when `strokes.length > MAX_SKETCH_STROKES` or total points `> MAX_SKETCH_POINTS` (`FH-D07`).
   - `"Draw inside"` / `"Finish drawing"` toggle button wiring `freehandUiState(props.editor).setActiveSketchId(...)` from `../freehand-state.ts` (disabled when `readOnly` or locked).
   - Preflighted action buttons (disabled when `readOnly` or locked, displaying exact rejection reason as tooltip/inline notice when preflight fails or action returns `{ ok: false }`):
     - `"Clear strokes"` (`clearSketchStrokes`)
     - `"Explode to strokes"` (`convertSketchToFreehand`)
     - `"Flatten to vector path"` (`flattenSketchToPath`, preflighted via `canFlattenSketchToPath`, disabled with clear reason on mixed-paint or pressured sketches, `FH-D06`).
2. `packages/ui-solid/src/inspector/StrokeSection.tsx` (imitate existing `draw.freehand` controls; import `canConvertFreehandToSketch`, `convertFreehandToSketch` directly from `../../../core/src/freehand/actions.ts` matching `packages/ui-solid/src/ExportDialog.tsx:17`):
   - Add `Brush preset` select (`Pen`, `Marker`, `Highlighter`) updating `semantic.brush`.
   - Add `"Pack into Freehand write box"` button preflighted via `canConvertFreehandToSketch(editor, [element.id])` (disabled with exact `incompatible-paint` / `has-references` reason tooltip when source has gradient/dashes/closed fill/custom cap/effects; calls `convertFreehandToSketch(editor, [element.id])` in place when supported).
3. `packages/ui-solid/src/Inspector.tsx`:
   - Add `"draw.sketch": "Freehand write"` to `typeLabel()`.
   - Render `<SketchSection editor={props.editor} element={element()} />` when `element().type === "draw.sketch"`.
4. `packages/ui-solid/src/inspector/sketch-section.test.ts` & `packages/ui-solid/src/test-dom/freehand-inspector.dom.tsx` (new):
   - Spawn `test-dom/freehand-inspector.dom.tsx` via `Bun.spawnSync` with `--conditions=browser --config=./test-dom/bunfig.toml --preload ./test-dom/setup.ts` (imitate `packages/ui-solid/src/cad-palette.test.ts:59-75` and `inspector/cad-edits.test.ts:132-148`; `FH-P02`).
   - Verify label edit, pad style select, overflow capacity banner at `513` strokes, draw-inside toggle updating `activeSketchId`, clear, explode, flatten disabled + reason on mixed-paint sketch, flatten enabled on uniform sketch, and `StrokeSection` brush preset + pack disabled/reason on gradient/dashed stroke vs. supported pack.

## Pitfalls

- All action buttons MUST respect `editor.readOnly` and `element.locked`.
- Surface exact preflight rejection messages (`incompatible-paint`, `has-references`, `capacity-exceeded`) so users know why Flatten or Pack is disabled (`FH-D06`).
- Use existing inspector CSS classes/tokens only; no raw color literals; do not edit `test-dom/setup.ts` or `bunfig.toml`.

## Tests (input -> expected) in `packages/ui-solid/src/inspector/sketch-section.test.ts` (+ `test-dom/freehand-inspector.dom.tsx`)

- Label input / pad style select -> updates `semantic.label` and `semantic.padStyle`.
- Sketch with `513` strokes -> renders capacity warning banner; `"Draw inside"` -> sets `activeSketchId(sketch.id)`.
- Mixed-paint or pressured sketch -> `"Flatten to vector path"` is disabled with explanatory reason; uniform sketch -> converts in place to `draw.path`.
- Standalone `draw.freehand` with `strokeDashArray: [6, 4]` or `strokeGradient` -> `"Pack into Freehand write box"` disabled with `incompatible-paint` reason; plain stroke -> packs in place to `draw.sketch`.

## Acceptance criteria

- `SketchSection`, `StrokeSection`, and `Inspector` wiring match Section 6.5; `sketch-section.test.ts` and Biome pass.

## Verification

- `bunx biome check packages/ui-solid/src/inspector/SketchSection.tsx packages/ui-solid/src/inspector/StrokeSection.tsx packages/ui-solid/src/Inspector.tsx packages/ui-solid/src/inspector/sketch-section.test.ts packages/ui-solid/src/test-dom/freehand-inspector.dom.tsx && bun test packages/ui-solid/src/inspector/sketch-section.test.ts`

## Progress

2026-11-29: Implemented inspector dispatch, sketch editing, capacity notices, draw-inside toggle, action feedback, brush selection, and pack/flatten preflight. Browser DOM coverage and focused Biome/Bun gate added. Clear and explode now preflight locked, missing, unsupported-page, empty, connected-reference, and locked-container conditions with explicit reasons; read-only and locked editing controls are covered by DOM assertions. Formal review and integration remain downstream. Fresh-read intent and hashes are recorded under `tmp/freehand-s985/freehand-13-ui-inspector/`.

Continuation: focused Biome and Bun gate passed (exit 0, 1 test, 0 failures); log `tmp/freehand-s985/freehand-13-ui-inspector/continuation-attempt-3.log`. Workspace-wide typecheck is reserved for integration.
