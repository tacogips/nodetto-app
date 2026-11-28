# freehand-01-ir — Freehand IR PageKind, PageMode, draw.freehand extensions, and draw.sketch

- Wave: 1 | `dependsOn`: none | Design: `design-docs/specs/design-freehand.md` (Sections 3, 4.1-4.5)
- Owned source/tests: `packages/ir/src/types.ts`, `packages/ir/src/semantics/drawing.ts`, `packages/ir/src/semantics.ts`, `packages/ir/src/registry/drawing.ts`, `packages/ir/src/registry.ts`, `packages/ir/src/index.ts`, `packages/ir/src/freehand.test.ts` (new), `packages/ir/src/registry.test.ts`, `packages/ir/src/page-content.test.ts`
- Plan file: `impl-plans/active/freehand-01-ir.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Establish the additive IR contract for `freehand` page kind/mode, upgraded `draw.freehand` brush metadata, and the multi-stroke `draw.sketch` node shape without breaking legacy documents or bumping `SCHEMA_VERSION`.
Non-goals: do not bump `SCHEMA_VERSION`, do not alter `COORDINATE_PRECISION`, do not change `pageAcceptsElementType` behavior for CAD/non-CAD pages, and do not add DOM/Node APIs or edit `packages/core`/`packages/io`.

## Changes

1. `packages/ir/src/types.ts` (imitate `PAGE_KINDS`, `PAGE_MODES`, `KIND_PAGE_MODES`, `pageModeOf`):
   - Append `"freehand"` to `PAGE_KINDS` immediately before `CAD_PAGE_KIND`; add `"freehand"` to `PAGE_MODES` right after `"flow"`; add `freehand: "freehand"` to `KIND_PAGE_MODES` (NOT `DEDICATED_PAGE_MODES`).
   - Update `pageModeOf(page)`: return `"cad3d"` if `page.kind === CAD_PAGE_KIND`; else return `"freehand"` if `page.mode === "freehand"`; else preserve existing `DEDICATED_PAGE_MODES[page.kind] ?? (page.mode === "cad3d" ? undefined : page.mode) ?? KIND_PAGE_MODES[page.kind]`.
2. `packages/ir/src/semantics/drawing.ts` & `packages/ir/src/semantics.ts` (imitate `FreehandSemantic`, `PathSemantic`):
   - Export `FREEHAND_BRUSHES = ["pen", "marker", "highlighter"] as const`, `FreehandBrush`, `SKETCH_PAD_STYLES = ["plain", "ruled", "grid", "dots"] as const`, `SketchPadStyle`, `MAX_SKETCH_STROKES = 512`, `MAX_SKETCH_POINTS = 20000`, `MIN_SKETCH_VIEWBOX = 1`, `DEFAULT_SKETCH_VIEWBOX_WIDTH = 320`, `DEFAULT_SKETCH_VIEWBOX_HEIGHT = 220`, `MIN_SKETCH_STROKE_WIDTH = 0.1`.
   - Extend `FreehandSemantic` with optional `brush?: FreehandBrush`, `smoothing?: number`, `streamline?: number`.
   - Add `SketchPoint extends FreehandPoint { readonly break?: boolean }`, `SketchStroke` (`id`, `points`, `closed?`, `brush?`, `color?`, `width?`, `opacity?`, `blendMode?`, `smoothing?`, `streamline?`), and `SketchSemantic` (`label?`, `viewBoxWidth?`, `viewBoxHeight?`, `padStyle?`, `strokes`).
   - Map `"draw.sketch": SketchSemantic` in `SemanticByType` (`packages/ir/src/semantics.ts`) and re-export all new symbols from `packages/ir/src/index.ts`.
3. `packages/ir/src/registry/drawing.ts` & `packages/ir/src/registry.ts` (imitate `DRAW_FREEHAND`, `DRAW_PATH`):
   - Extract shared `validateFreehandPoint(out, point, at)` reused by `DRAW_FREEHAND`, `DRAW_PATH`, and `DRAW_SKETCH`.
   - Update `DRAW_FREEHAND`: `keyOrder.keys = ["points", "closed", "brush", "smoothing", "streamline"]`; validate optional `brush` in `FREEHAND_BRUSHES`, `smoothing` and `streamline` in `[0, 1]`.
   - Add `DRAW_SKETCH` (`type: "draw.sketch"`, `category: "node"`, `onReferenceDeleted: "detach"`, `references: noReferences`) registered immediately after `DRAW_FREEHAND` in `packages/ir/src/registry.ts`.
   - `DRAW_SKETCH.keyOrder`: top keys `["label", "viewBoxWidth", "viewBoxHeight", "padStyle", "strokes"]` with `coordinates: ["viewBoxWidth", "viewBoxHeight"]`; stroke keys `["id", "points", "closed", "brush", "color", "width", "opacity", "blendMode", "smoothing", "streamline"]`; point keys `["x", "y", "pressure", "controlIn", "controlOut", "break"]` with `coordinates: ["x", "y"]` and `controlIn`/`controlOut` coordinates `["x", "y"]`.
   - `DRAW_SKETCH.validateSemantic`: `label` optional string (`allowEmpty: true`); `viewBoxWidth`/`viewBoxHeight` optional finite numbers `>= MIN_SKETCH_VIEWBOX (1)`; `padStyle` optional enum; `strokes` required array (empty allowed); each stroke requires unique non-empty `id` (`error("sketch.strokeDuplicate")` on duplicate), non-empty `points` (`error("sketch.points")` on empty), optional `break` boolean per point, optional `brush`, non-empty `color`, `width >= 0.1`, `opacity`/`smoothing`/`streamline` in `[0, 1]`, `blendMode` in `BLEND_MODES`. Emit `warning("sketch.capacityExceeded", ...)` (NOT error) when `strokes.length > 512` or total points `> 20000`.

## Pitfalls

- Do NOT emit an error when `strokes.length > 512` or total points `> 20000`; `FH-D07` requires a non-blocking `warning("sketch.capacityExceeded")` so concurrent Yjs merges can save and reload without losing ink.
- Do NOT admit `viewBoxWidth`/`viewBoxHeight < 1` (`0`, `0.004`, `0.5` must fail validation; `FH-D01`).
- Keep `DRAW_FREEHAND` `"points"` and `"closed"` first in `keyOrder` so existing golden fixtures stay byte-identical.
- Keep `noUncheckedIndexedAccess` clean; do not touch `packages/io`, `packages/core`, or `SCHEMA_VERSION`.

## Tests (input -> expected)

- `packages/ir/src/freehand.test.ts`:
  - `pageModeOf` on `freehand` page with omitted mode -> `"freehand"`; on `bpmn`/`breadboard`/`pcb` with `mode: "freehand"` -> `"freehand"`; on `cad3d` with `mode: "freehand"` -> `"cad3d"`.
  - Legacy `draw.freehand` without `brush`/`smoothing`/`streamline` -> valid; upgraded `draw.freehand` with valid/invalid `brush`/`smoothing`/`streamline` -> valid / expected error.
  - `draw.sketch` with `strokes: []` -> valid; `SketchPoint.break: true` -> valid; duplicate stroke IDs -> error `sketch.strokeDuplicate`; empty stroke `points: []` -> error `sketch.points`; `viewBoxWidth` `0`, `0.004`, `0.5` -> error; `1`, `1.004` -> valid; `width: 0.05` -> error; `width: 0.1` -> valid.
  - `draw.sketch` with `513` strokes or `20001` points -> `hasErrors === false` and emits warning code `"sketch.capacityExceeded"`.
- `packages/ir/src/registry.test.ts`: extend pinned `ELEMENT_TYPES` with `"draw.sketch"`.
- `packages/ir/src/page-content.test.ts`: assert `draw.freehand` and `draw.sketch` are accepted on all 11 non-`cad3d` page kinds and rejected on `"cad3d"`.

## Acceptance criteria

- All new IR types, constants, registry definitions, and exports compile with strict TypeScript and `noUncheckedIndexedAccess`.
- `SCHEMA_VERSION` stays `1`; `registry.test.ts`, `page-content.test.ts`, and `freehand.test.ts` pass with positive counts.
- Biome passes on all owned files.

## Verification

- `bunx biome check packages/ir/src/types.ts packages/ir/src/semantics/drawing.ts packages/ir/src/semantics.ts packages/ir/src/registry/drawing.ts packages/ir/src/registry.ts packages/ir/src/index.ts packages/ir/src/freehand.test.ts packages/ir/src/registry.test.ts packages/ir/src/page-content.test.ts && bun test packages/ir/src/freehand.test.ts packages/ir/src/registry.test.ts packages/ir/src/page-content.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.
