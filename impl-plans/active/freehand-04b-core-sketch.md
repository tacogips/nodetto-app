# freehand-04b-core-sketch — draw.sketch ShapeUtil, Immutable ViewBox, Pad Spec, Registration & Core Exports

- Wave: 3 | `dependsOn`: `freehand-03-core-algo`, `freehand-04a-core-tools` | Design: `design-docs/specs/design-freehand.md` (Sections 4.5, 5.3, 5.6, FH-D01, FH-D03)
- Owned source/tests: `packages/core/src/shapes/sketch.ts` (new), `packages/core/src/shapes/index.ts`, `packages/core/src/rotation.ts`, `packages/core/src/editor/style-text.ts`, `packages/core/src/shape-warnings.ts`, `packages/core/src/text-layout-lint/engine.ts`, `packages/core/src/index.ts`, `packages/ui-solid/src/tools.ts`, `packages/core/src/shapes/sketch.test.ts` (new), `packages/core/src/shape-warnings.test.ts`, `packages/core/src/semantic-field-audit.test.ts`
- Plan file: `impl-plans/active/freehand-04b-core-sketch.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Implement `draw.sketch` core geometry (`sketchViewBox`, coordinate transforms, subpath splitting, `sketchGeometry`, O(1) `sketchPadPatternSpec`, `sketchShapeUtil`), register it across shape/rotation/editable-label/lint/warning registries, and export Wave 2-3 freehand symbols from `@nodetto/core` and `packages/ui-solid/src/tools.ts` to unblock all Wave 4 plans in parallel.
Non-goals: do not implement eraser, conversion actions, SVG export, or gestures yet (owned by Wave 4-5 plans).

## Changes

1. `packages/core/src/shapes/sketch.ts` (new; imitate `packages/core/src/shapes/freehand.ts` and `packages/core/src/shapes/geo.ts`):
   - Export `DEFAULT_SKETCH_WIDTH = 320`, `DEFAULT_SKETCH_HEIGHT = 220`, `SKETCH_HEADER_HEIGHT = 24`, `SKETCH_PAD_STEP = 24`.
   - `sketchViewBox(element)`: returns `{ width: Math.max(MIN_SKETCH_VIEWBOX, semantic.viewBoxWidth ?? DEFAULT_SKETCH_VIEWBOX_WIDTH), height: Math.max(MIN_SKETCH_VIEWBOX, semantic.viewBoxHeight ?? DEFAULT_SKETCH_VIEWBOX_HEIGHT) }` — NEVER reads `element.visual.width` or `element.visual.height` (`FH-D01`).
   - `sketchPageToLocal(element, box, pagePoint)` and `sketchLocalToPage(element, box, localPoint)`: exact inverses honoring `visual.rotation`.
   - `strokePointRuns(points: readonly SketchPoint[]): FreehandPoint[][]`: single O(N) pass splitting on `index > 0 && point.break === true`.
   - `sketchPadPatternSpec(padStyle: SketchPadStyle | undefined)`: O(1) 24x24 tile descriptor (`"plain"` -> `null`, `"ruled"` -> horizontal line at `y = 23.5`, `"grid"` -> `"M24 0 H0 V24"`, `"dots"` -> circle `(12, 12, r = 1.2)`). NEVER enumerate per-dot/per-line coordinates (`FH-D03`).
   - `sketchGeometry(element, box)`: WeakMap-cached on `semantic.strokes` + `(box.width, box.height, viewBoxWidth, viewBoxHeight)`. Maps stroke points/handles from `viewBox` into `[0..box.width] x [0..box.height]`, computes `renderedWidth = Math.max(0.5, (stroke.width ?? preset.width) * Math.sqrt(scaleX * scaleY))`, and for each run computes `path = strokePath(run, runClosed)` (`runClosed = stroke.closed === true && runs.length === 1`) plus optional `pressureOutline` using `pressureStrokeOutline` per brush rule.
   - `sketchShapeUtil: ShapeUtil`: `type: "draw.sketch"`, `canResize: true`, `getBounds` (`Math.max(24, width ?? 320)` x `Math.max(24, height ?? 220)`), box/rounded-rect `hitTest`, non-destructive `resize` returning `{ visual: { ...box } }`, `defaultSemantic()` emitting `{ strokes: [], viewBoxWidth: 320, viewBoxHeight: 220, padStyle: "plain" }`, `defaultVisual()` emitting `{ x: 0, y: 0, width: 320, height: 220, style: { cornerRadius: 8 } }`.
2. Registrations & exports:
   - `packages/core/src/shapes/index.ts`: register `sketchShapeUtil`.
   - `packages/core/src/rotation.ts`: add `"draw.sketch"` to `ROTATABLE_LEAF_TYPES`.
   - `packages/core/src/editor/style-text.ts`: add `"draw.sketch": "label"` to `EDITABLE_FIELDS` (`editableFieldOf`) AND add `"draw.sketch"` to `OPTIONAL_LABEL_TYPES` (lines 68-76) so clearing a sketch's label via `editor.setText` removes the optional `label` key instead of leaving `""` (`FH-P03`).
   - `packages/core/src/shape-warnings.ts`: for `draw.sketch`, emit `"Exceeds recommended limit (512 strokes / 20,000 points); erase strokes or start a new box"` when `strokes.length > MAX_SKETCH_STROKES` or total points `> MAX_SKETCH_POINTS`.
   - `packages/core/src/text-layout-lint/engine.ts` (lines 69-76): skip pushing label-less `"draw.sketch"` elements into `bodies` (matching `draw.freehand`/`draw.path` exclusion while preserving all existing exclusions; `FH-P03`).
   - `packages/core/src/index.ts`: export `presets.ts`, `smooth.ts`, `pressureStrokeGeometry`, `PressureRange`, `PressureStrokeGeometry`, `shapes/sketch.ts`, `FREEHAND_TOOLS`, and `isFreehandTool`.
   - `packages/ui-solid/src/tools.ts`: re-export `FREEHAND_TOOLS`, `isFreehandTool`.

## Pitfalls

- `sketchViewBox` MUST NEVER read `visual.width`/`visual.height`: resizing a `320x220` omitted-viewBox sketch to `640x440` must scale `(160, 110)` -> `(320, 220)` and restore `(160, 110)` on undo (`FH-D01`).
- Keep `defaultVisual()` free of literal `fill`/`stroke` so canvas-mode theme defaults apply.
- `semantic-field-audit.test.ts` checks all default semantics for unknown fields — ensure zero warnings.

## Tests (input -> expected)

- `packages/core/src/shapes/sketch.test.ts`:
  - Omitted viewBox `320x220` sketch with point `(160, 110)` resized to `640x440` -> rendered `(320, 220)`, undo restores `(160, 110)`.
  - `sketchPageToLocal` <-> `sketchLocalToPage` roundtrip under `rotation = 37` and anisotropic scale -> error `< 1e-6`.
  - `strokePointRuns` with `break: true` -> splits into multiple open runs; `sketchPadPatternSpec` on `1e9 x 1e9` box -> O(1) descriptor.
  - Connector boundary and picking on empty and populated rotated `draw.sketch` -> hits box interior/boundary; `editor.setText` clearing a sketch label omits `semantic.label`; `lintTextLayoutPage` on a `freeform` page with an overlapping label-less `draw.sketch` -> emits no body-overlap warning.
- `packages/core/src/shape-warnings.test.ts`: `draw.sketch` with `513` strokes or `20001` points -> emits capacity warning; `<= 512` and `<= 20000` -> `[]`.
- `packages/core/src/semantic-field-audit.test.ts`: passes with `draw.sketch` registered.

## Acceptance criteria

- `draw.sketch` is registered, rotatable, label-editable (with `OPTIONAL_LABEL_TYPES`), warning-aware, lint-excluded when label-less (`engine.ts`), and re-exported cleanly from `@nodetto/core` and `packages/ui-solid/src/tools.ts`.
- All three test suites and Biome pass.

## Verification

- `bunx biome check packages/core/src/shapes/sketch.ts packages/core/src/shapes/index.ts packages/core/src/rotation.ts packages/core/src/editor/style-text.ts packages/core/src/shape-warnings.ts packages/core/src/text-layout-lint/engine.ts packages/core/src/index.ts packages/ui-solid/src/tools.ts packages/core/src/shapes/sketch.test.ts packages/core/src/shape-warnings.test.ts packages/core/src/semantic-field-audit.test.ts && bun test packages/core/src/shapes/sketch.test.ts packages/core/src/shape-warnings.test.ts packages/core/src/semantic-field-audit.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.
