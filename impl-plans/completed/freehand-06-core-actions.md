# freehand-06-core-actions — Preflighted Sketch Clear, Append, Explode, Pack, and Flatten Actions

- Wave: 4 | `dependsOn`: `freehand-04b-core-sketch` | Design: `design-docs/specs/design-freehand.md` (Sections 3, 5.5, FH-D06, FH-D07)
- Owned source/tests: `packages/core/src/freehand/actions.ts` (new), `packages/core/src/freehand/actions.test.ts` (new)
- Plan file: `impl-plans/active/freehand-06-core-actions.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Implement atomic, preflighted, reference-safe core actions for `draw.sketch` and `draw.freehand`: `appendSketchStroke`, `clearSketchStrokes`, `convertSketchToFreehand`, `canConvertFreehandToSketch`, `convertFreehandToSketch`, `canFlattenSketchToPath`, and `flattenSketchToPath`, all returning `FreehandActionResult<T>` and running inside one undo step.
Non-goals: do not edit `packages/core/src/index.ts` or `freehand-gesture.ts` (owned by Wave 5 `freehand-09-core-gesture-collab`); do not alter `packages/core/src/commands.ts` or `draw.path` schema.

## Changes

1. `packages/core/src/freehand/actions.ts` (new; imitate `convertElement` usage in `packages/core/src/commands.ts:798-838`):
   - Export `FreehandActionResult<T = ElementId>` (`{ ok: true, result: T }` | `{ ok: false, code: "not-found" | "locked" | "empty" | "unsupported-page" | "incompatible-paint" | "has-references" | "capacity-exceeded", message: string }`).
   - Helper `hasCascadingReferrers(editor, elementId)`: scans current page elements for any element whose `ElementTypeDefinition.onReferenceDeleted === "cascade"` (e.g. `edge.generic`) references `elementId`.
   - `appendSketchStroke(editor, sketchId, stroke)`: preflights element existence, unlocked state, `strokes.length + 1 <= MAX_SKETCH_STROKES`, and `totalPoints + stroke.points.length <= MAX_SKETCH_POINTS`; commits via `updateSemantic` in one undo step.
   - `clearSketchStrokes(editor, sketchId)`: sets `semantic.strokes = []` in one undo step (preserving container & attached edges).
   - `convertSketchToFreehand(editor, sketchId)` (Explode):
     - Reject `"empty"` if no strokes; if total expanded runs `> 1` and `hasCascadingReferrers(editor, sketchId)`, reject atomically with `"has-references"` before any mutation.
     - 1-to-1 single run: call `convertElement` in place (`type: "draw.freehand"`) preserving `element.id`, attached connectors, rotation, and brush/paint style.
     - 1-to-N unreferenced: create `draw.freehand` elements with globally unique `newElementId()` ULIDs (expanding `SketchPoint.break` subpaths into separate elements), preserving rotation, scaled coordinates, and stroke paint, and delete source sketch in one batch.
   - `canConvertFreehandToSketch(editor, ids)` & `convertFreehandToSketch(editor, ids)` (Pack):
     - Preflight non-`cad3d` page, unlocked elements, stroke/point capacity (`<= 512`, `<= 20000`), and **standalone-to-sketch paint compatibility (`FH-D06`)**: reject `"incompatible-paint"` if ANY source `draw.freehand` has `strokeGradient`, `resolvedStrokeDashArray(style).length > 0`, closed non-transparent `fill` or `fillGradient`, `strokeCap` not `"round"`/undefined, `strokeJoin` not `"round"`/undefined, or any enabled `effects`.
     - N > 1 with cascading referrers on any source: reject `"has-references"` atomically.
     - 1-to-1 single source: use `convertElement` in place (`type: "draw.sketch"`, preserving `element.id` and attached edges, `viewBoxWidth/Height` from normalized bounds clamped `>= 1`).
     - N-to-1 unreferenced: compute tight enclosing box, map strokes into `viewBox`, generate ULIDs via `newElementId()`, insert `draw.sketch`, delete sources in one batch.
   - `canFlattenSketchToPath(editor, sketchId)` & `flattenSketchToPath(editor, sketchId)`:
     - Reject `"empty"` if no strokes.
     - Paint compatibility preflight (`FH-D06`): reject `"incompatible-paint"` if strokes differ in effective `{ color, renderedWidth, opacity, blendMode }` OR if ANY stroke uses pressure-modulated width (`pen`/`marker` with any `pressure !== undefined`).
     - When compatible: use `convertElement` in place (`type: "draw.path"`, keeping `element.id` and ALL attached edges/containers!), converting every subpath run into a `PathContour` in normalized path coordinates and applying the shared visual style in one undo step.

## Pitfalls

- NEVER delete a source element before every preflight check passes.
- ALWAYS use `convertElement` in place for 1-to-1 conversions (`flattenSketchToPath`, 1-stroke `convertSketchToFreehand`, 1-stroke `convertFreehandToSketch`) so attached `edge.generic` connectors stay intact (`FH-D06`).
- On `convertFreehandToSketch`, NEVER drop `strokeGradient`, dashes, closed fills, custom caps/joins, or enabled effects silently — reject `"incompatible-paint"`.

## Tests (input -> expected) in `packages/core/src/freehand/actions.test.ts`

- Mixed-paint sketch (red pen + yellow highlighter) or pressured pen sketch -> `flattenSketchToPath` returns `{ ok: false, code: "incompatible-paint" }`, sketch & attached `edge.generic` unchanged.
- Uniform-paint sketch with attached `edge.generic` -> `flattenSketchToPath` succeeds in place keeping same `id` and attached edge; 1-step undo restores `draw.sketch`.
- Standalone `draw.freehand` with `strokeGradient` / `strokeDashArray: [6,4]` / closed `fill` / `strokeCap: "butt"` / enabled `effects` (both single and multi-select) -> `convertFreehandToSketch` returns `{ ok: false, code: "incompatible-paint" }` without mutation.
- Supported single `draw.freehand` with attached `edge.generic` -> `convertFreehandToSketch` preserves `id` + edge in place; 1-step undo restores.
- Multi-stroke sketch with attached `edge.generic` -> `convertSketchToFreehand` returns `{ ok: false, code: "has-references" }`; disconnected multi-stroke sketch explodes into unique ULIDs and restores in 1-step undo.
- `appendSketchStroke` at `512` strokes or `20000` points -> returns `{ ok: false, code: "capacity-exceeded" }` without mutation.

## Acceptance criteria

- All conversion and mutation actions obey atomic preflight, paint preservation, reference safety, and 1-step undo; `actions.test.ts` and Biome pass.

## Verification

- `bunx biome check packages/core/src/freehand/actions.ts packages/core/src/freehand/actions.test.ts && bun test packages/core/src/freehand/actions.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.

### 2026-11-28 implementation

- Added `packages/core/src/freehand/actions.ts` and `actions.test.ts`; fresh-read initial state was missing for both, final git blob hashes `4980774e134c9220e8df666e0c628637179c43de` and `569a944bfcc19d9f939f062bdac68795f7b56dc4`, respectively. Per-edit intentions and intermediate hashes are recorded in `tmp/freehand-s983/freehand-06-core-actions/`.
- Implemented capacity checks, paint and reference preflight, conversions and undoable commands. Focused Biome and Bun gate passed 8 tests, 0 failures (`gate-04.log`); scoped strict TypeScript check passed (`typecheck-03.log`). Earlier fixture and typing failures were corrected; complete logs are retained in the evidence directory.
- Self-check identified remaining paint-compositing and multi-source packing contract questions; implementation is incomplete pending their correction and new verification. Formal review and integration remain downstream.
- This plan's fresh-read pre-edit git blob was `07dddd7a7c7f1f4615eabd429d69ca65e715c832`; the post-edit hash is recorded in the handoff evidence.
