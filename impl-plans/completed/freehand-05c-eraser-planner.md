# freehand-05c-eraser-planner — Rendered-Metric planEraseSegment, AABB Early Reject, Sketch Mapping, Dash Phase, Reference Safety, and Capacity Preflight

- Wave: 1 (session 986 final 4 plans; split 3 of 3 from `freehand-05-core-eraser`) | `dependsOn`: none (accepted prerequisite `freehand-05b-eraser-pressure` is already landed on `feat/freehand-mode` at `438f3c8`) | Design: `design-docs/specs/design-freehand.md` (Sections 3 `FH-D02`, `FH-D07`, `FH-D10`, 5.4 steps 1-2 & 5-7, plus `FH-S985-ZERO-LENGTH-DASH` survivor phase)
- Owned source/tests: `packages/core/src/freehand/eraser.ts`, `packages/core/src/freehand/eraser.test.ts`
- Plan file: `impl-plans/active/freehand-05c-eraser-planner.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Implement `planEraseSegment` and its public planner types in `packages/core/src/freehand/eraser.ts` plus its full acceptance regression suite in `packages/core/src/freehand/eraser.test.ts` in one clean pass, wiring unrotated box-rendered coordinates, conservative square-cap-safe AABB early rejection, `draw.sketch` immutable-viewBox mapping with `SketchPoint.break: true` in-place updates, per-survivor `strokeDashOffset` phase preservation (`FH-D02`, `FH-S985-ZERO-LENGTH-DASH`), `FH-D10` connected-edge reference safety using `{ type: "deleteElements", ids: [id] }` (`packages/core/src/commands.ts:92`), and atomic `MAX_SKETCH_POINTS`/`MAX_PATH_POINTS` capacity preflight.

Non-goals:
- Do NOT edit `packages/core/src/freehand-gesture.ts` or `packages/core/src/index.ts` (owned by Wave 2 `freehand-09-core-gesture-collab`).
- Do NOT edit `packages/core/src/freehand/actions.ts`, `packages/core/src/commands.ts`, or `design-docs/specs/design-freehand.md`.
- Do NOT regress any existing `05a`/`05b` `splitRunByEraser` tests (34 passing baseline tests in `packages/core/src/freehand/eraser.test.ts`).

## Changes

1. `packages/core/src/freehand/eraser.ts` (imitate `packages/core/src/freehand/actions.ts:238-334` for cascading referrer scanning, detaching container `memberIds` updates, `newElementId()` ULID generation, and `{ type: "deleteElements", ids: [id] }`):
   - Export types and planner entry point:
     ```ts
     export type EraserMode = "stroke" | "partial";
     export interface EraserStrokeSegment {
       readonly from: Vec;
       readonly to: Vec;
       readonly radius: number;
     }
     export interface PlanEraseOptions {
       readonly mode?: EraserMode;
       readonly targetSketchId?: ElementId;
     }
     export interface ErasePlanResult {
       readonly commands: readonly Command[];
       readonly erasedCount: number;
       readonly rejected?: "capacity" | "has-references";
       readonly message?: string;
     }
     export function planEraseSegment(
       editor: Editor,
       segment: EraserStrokeSegment,
       options?: PlanEraseOptions,
     ): ErasePlanResult;
     ```
   - **Candidate filtering**: iterate current page's unlocked, visible `draw.freehand` and `draw.sketch` elements (or only `targetSketchId` if provided and unlocked/visible on the current page). Skip locked or hidden elements (`isLocked`/`isHidden` via `editor.createShapeContext()` or element visual/locked checks matching `packages/core/src/freehand/actions.ts`).
   - **Unrotated box-rendered space**: map `(segment.from, segment.to)` into `[0..box.width] x [0..box.height]` via `rotatePoint(p, boxCenter(box), -rotation) - (box.x, box.y)`; never scale `segment.radius` into viewBox coordinates.
   - **Conservative AABB early reject**: compute each candidate stroke's centerline AABB in box-rendered space expanded by `segment.radius + maxInkRadius` before flattening or invoking `splitRunByEraser`, where `maxInkRadius` is:
     - `renderedWidth * 0.9` for pressured pen or brushless legacy strokes,
     - `renderedWidth * 0.59` for pressured marker strokes,
     - `(renderedWidth / 2) * Math.SQRT2` for uniform solid or dashed strokes with `strokeCap === "square"` (so oblique square-cap corners such as `(0,0)->(100,100)` at `(0,-2.6), r=0.1` are NEVER early-rejected),
     - `renderedWidth / 2` for uniform round/butt/highlighter strokes.
     Skip immediately if disjoint from the eraser segment AABB. Untouched misses are NEVER flattened, rewritten, or emitted as commands.
   - **Mode `"stroke"` (default)**:
     - Standalone `draw.freehand`: on hit via `splitRunByEraser`, emit `{ type: "deleteElements", ids: [element.id] }`.
     - `draw.sketch`: inspect each subpath run via `strokePointRuns` (`packages/core/src/shapes/sketch.ts`); remove hit subpath runs in place under existing `stroke.id` (clearing leading `break` on the new first point and clearing `closed` if opened), or remove `stroke` from `semantic.strokes` if 0 runs survive. Always allowed even on overflowed sketches.
   - **Mode `"partial"`**:
     - `draw.sketch`: map surviving rendered points back to immutable `sketchViewBox(element)` via `(x * viewBox.width / box.width, y * viewBox.height / box.height)` preserving interpolated `pressure`; join surviving runs into `stroke.points` with `break: true` on each subsequent run's first point while keeping existing `stroke.id` (or drop `stroke` if 0 runs survive). Before emitting `updateSemantic`, check `nextTotalPoints <= Math.max(MAX_SKETCH_POINTS, currentTotalPoints)` — if exceeded, reject that stroke's cut atomically (`rejected: "capacity"`, clear message) with 0 mutating commands for that sketch.
     - Standalone `draw.freehand` (`FH-D02` + `FH-D10`):
       - When dashed (`pattern = resolvedStrokeDashArray(style)`, `cycle > 0`), compute each survivor's style with `strokeDashOffset: phasePreservedDashOffset(style.strokeDashOffset ?? 0, run.sStart, cycle)`.
       - `0` surviving runs -> `{ type: "deleteElements", ids: [element.id] }`.
       - `1` surviving run -> compute `subBox` in original unrotated frame, rotate `boxCenter(subBox)` around `boxCenter(oldBox)` by `+rotation` to compute `newBox` (preserving exact world position and `rotation`), normalize surviving points into `newBox`, preflight `<= MAX_PATH_POINTS`, and commit in place via `updateSemantic` + `updateVisual` on the **original `element.id`** (clearing `closed` if opened, keeping `brush`/`smoothing`/`streamline`, applying phase-preserved `strokeDashOffset` when dashed; NEVER calling `deleteElements`).
       - `K >= 2` surviving runs -> scan document elements for cascading referrers (`onReferenceDeleted === "cascade"`, e.g. `edge.generic` referencing `element.id`). If any exist, reject atomically (`rejected: "has-references"`, clear message) leaving stroke and edges untouched. Otherwise preflight `<= MAX_PATH_POINTS` per fragment, update `element.id` in place for run 0 (`updateSemantic` + `updateVisual`), and emit `createElement` commands for runs `1..K-1` with globally unique `newElementId()` ULIDs, adjacent fractional `index` keys, inherited `brush`/`smoothing`/`streamline`/`visual.style` + per-run phase-preserved `strokeDashOffset`, updating any detaching container `frame`/`group` `memberIds` to include the newly inserted IDs.

2. `packages/core/src/freehand/eraser.test.ts`:
   - Keep all 34 existing `05a`/`05b` tests untouched and passing.
   - Add `planEraseSegment` acceptance regressions covering every case in the Tests section below.

## Invariants & pitfalls

- NEVER emit `{ type: "deleteElement", id }` — the valid `Command` union member at `packages/core/src/commands.ts:92` is `{ type: "deleteElements", ids: [id] }`.
- NEVER use `renderedWidth / 2` for `strokeCap === "square"` AABB expansion — oblique square-cap corners reach `(renderedWidth / 2) * Math.SQRT2` from the endpoint.
- NEVER delete original `element.id` on 1-run standalone partial erasure (`FH-D10`), and NEVER use snapshot-local IDs like `stroke-1` (`FH-D07`).
- On misses (butt cap, dash gap, even-odd hole, distant strokes), return `commands: []`, `erasedCount: 0` so applying results never pushes an empty undo entry.
- Keep all per-element and per-point work strictly O(N) linear, `noUncheckedIndexedAccess`-safe, and free of DOM/Node APIs.
- Implement `planEraseSegment` and its tests in one clean pass, then run Biome check and `bun test` AFTER editing so behavioral verification exercises the new code.

## Tests (input -> expected) in `packages/core/src/freehand/eraser.test.ts`

- Anisotropic `4x`/`0.25x` stretched `draw.sketch` -> circular rendered hit/miss on both axes, surviving points roundtrip accurately into immutable `sketchViewBox` with `SketchPoint.break: true` under original `stroke.id`.
- Oblique square-cap open solid `draw.freehand` `(0,0)->(100,100), w=4, strokeCap:"square"` -> `planEraseSegment` at `(0,-2.6), r=0.1` hits in BOTH `"stroke"` and `"partial"` modes (never early-rejected by AABB).
- Open unpressured undashed `draw.freehand` `(0,0)->(100,0), w=4`: `strokeCap:"butt"` at `(-2,0), r=1` -> 0 commands and unchanged undo history in both modes; positive `strokeCap:"round"` control -> hits in both modes.
- Tapered pen AND brushless legacy `draw.freehand` `(0,0,p=0)->(10,0,p=1), w=10` via `planEraseSegment`: `(5,6.1), r=1` hits in both modes; `(5,6.4), r=1` returns 0 commands in both modes.
- Dashed butt-capped `(0,0)->(100,0), w=4, [10,30]` via `planEraseSegment`: gap `(25,0), r=2` -> 0 commands and unchanged undo in both modes; partial `(5,0), r=2` -> `[0,3]` (`strokeDashOffset: 0`) + `[7,100]` (`strokeDashOffset: 7`) with downstream `dashPolyline` spans `[7,10]`, `[40,50]`, `[80,90]` identical and 1-step undo restoring original; whole-stroke `(5,0), r=2` -> deletes stroke.
- Dashed dot pattern `[0,20]` (`FH-S985-ZERO-LENGTH-DASH`) via `planEraseSegment`: round/square at `(40,0), r=0.25` erases whole stroke in `"stroke"` mode and removes only the `x=40` dot in `"partial"` mode with phase-preserved `strokeDashOffset` keeping `x=20` and `x=60`; butt at `(40,0), r=0.25` returns 0 commands.
- Closed figure-8 `(0,0),(100,100),(0,100),(100,0), p=0.5, w=20` via `planEraseSegment`: `(50,50), r=1` -> 0 commands and unchanged undo in both modes; `(25,25), r=1` and `(60,50), r=1` -> erase in both modes.
- Connected standalone `draw.freehand` with attached `edge.generic` (`FH-D10`): 1-run trim -> keeps original `id` + edge, 1-step undo restores; multi-run split -> `rejected: "has-references"`, 0 commands, stroke + edge untouched; disconnected multi-run split -> keeps original `id` on run 0 + globally unique ULIDs on extra runs.
- Rotated and resized standalone `draw.freehand` partial split preserves world position and rotation; `MAX_SKETCH_POINTS` overflow partial split returns `rejected: "capacity"` with 0 commands; locked/hidden elements skipped; `targetSketchId` restricts erasing to that sketch.

## Acceptance criteria

- `planEraseSegment` and all exported planner types are implemented in `packages/core/src/freehand/eraser.ts`.
- All `planEraseSegment` acceptance regressions above pass alongside all 34 existing `05a`/`05b` tests in `packages/core/src/freehand/eraser.test.ts` with strictly linear O(N) work, `noUncheckedIndexedAccess`-safe typing, and zero Biome issues.
- Verification command is run AFTER editing `eraser.ts` and `eraser.test.ts` and exits 0.

## Verification

- `bunx biome check packages/core/src/freehand/eraser.ts packages/core/src/freehand/eraser.test.ts && bun test packages/core/src/freehand/eraser.test.ts`

## Progress

Implementation and acceptance regressions remain pending. Baseline source hashes are recorded in `tmp/freehand-s986/freehand-05c-eraser-planner/pre-edit-hashes.txt`; the existing eraser tests passed (34 tests, zero failures) before implementation. After editing, record fresh source hashes and run the required verification command; the baseline does not satisfy that gate.
