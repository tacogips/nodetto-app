# freehand-05c-eraser-planner — Rendered-Metric planEraseSegment, AABB Early Reject, Sketch Mapping, Dash Phase, Reference Safety, and Capacity Preflight

- Wave: 1 (amended s985 round 1; split 3 of 3 from `freehand-05-core-eraser`) | `dependsOn`: none (accepted dependency `freehand-05b-eraser-pressure` verified at Wave 3 integration review; `packages/core/src/freehand/eraser.ts` sha256 `c62f5612b740681d7e384ba0644c488be35c981bf4f59f2e8c0357e5e9c7190e`, `eraser.test.ts` sha256 `e383ea537400545ce04dd723ba922762b6ed7e50d46ec56cc8846f3ed5995d92`) | Design: `design-docs/specs/design-freehand.md` (Sections 3 `FH-D02`, `FH-D07`, `FH-D10`, 5.4 steps 1-2 & 5-7, plus `FH-S985-ZERO-LENGTH-DASH` survivor phase)
- Owned source/tests: `packages/core/src/freehand/eraser.ts`, `packages/core/src/freehand/eraser.test.ts`
- Plan file: `impl-plans/active/freehand-05c-eraser-planner.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Implement `planEraseSegment` and its public planner types in `packages/core/src/freehand/eraser.ts`, wiring unrotated box-rendered coordinates, conservative square-cap-safe AABB early rejection, `draw.sketch` immutable-viewBox mapping with `SketchPoint.break: true` in-place updates, per-survivor `strokeDashOffset` phase preservation (`FH-D02`), `FH-D10` connected-edge reference safety using `{ type: "deleteElements", ids: [id] }` (`packages/core/src/commands.ts:92`), and atomic `MAX_SKETCH_POINTS`/`MAX_PATH_POINTS` capacity preflight.
Non-goals: do NOT edit `packages/core/src/freehand-gesture.ts` or `packages/core/src/index.ts` (owned by Wave 4 `freehand-09-core-gesture-collab`); do NOT edit `packages/core/src/freehand/actions.ts` or `packages/core/src/commands.ts`; do NOT regress any `05a`/`05b` `splitRunByEraser` tests.

## Changes

1. `packages/core/src/freehand/eraser.ts` (imitate `packages/core/src/freehand/actions.ts:238-334` for cascading referrer scanning, detaching container `memberIds` updates, `newElementId()` ULID generation, and `{ type: "deleteElements", ids: [id] }`):
   - Export `EraserMode = "stroke" | "partial"`, `EraserStrokeSegment` (`{ readonly from: Vec; readonly to: Vec; readonly radius: number }`), `PlanEraseOptions` (`{ readonly mode?: EraserMode; readonly targetSketchId?: ElementId }`), `ErasePlanResult` (`{ readonly commands: readonly Command[]; readonly erasedCount: number; readonly rejected?: "capacity" | "has-references"; readonly message?: string }`), and `planEraseSegment(editor: Editor, segment: EraserStrokeSegment, options?: PlanEraseOptions): ErasePlanResult`.
   - **Candidate filtering**: iterate current page's unlocked, visible `draw.freehand` and `draw.sketch` elements (or only `targetSketchId` if provided and unlocked/visible).
   - **Unrotated box-rendered space**: map `(segment.from, segment.to)` into `[0..box.width] x [0..box.height]` via `rotatePoint(p, boxCenter(box), -rotation) - (box.x, box.y)`; never scale `segment.radius` into viewBox coordinates.
   - **Conservative AABB early reject**: compute each candidate stroke's centerline AABB expanded by `segment.radius + maxInkRadius` before flattening, where `maxInkRadius` is `renderedWidth * 0.9` (pressured pen/legacy), `renderedWidth * 0.59` (pressured marker), `(renderedWidth / 2) * Math.SQRT2` (uniform solid/dashed with `strokeCap === "square"` so oblique square-cap corners like `(0,0)->(100,100)` at `(0,-2.6), r=0.1` are NEVER early-rejected!), and `renderedWidth / 2` (uniform round/butt/highlighter). Skip immediately if disjoint from the eraser segment AABB. Untouched misses are NEVER flattened or rewritten.
   - **Mode `"stroke"` (default)**:
     - Standalone `draw.freehand`: on hit, emit `{ type: "deleteElements", ids: [element.id] }`.
     - `draw.sketch`: remove hit subpath runs in place under existing `stroke.id` (clearing leading `break` on new first point, clearing `closed` if opened), or remove `stroke` from `semantic.strokes` if 0 runs survive. Always allowed even on overflowed sketches.
   - **Mode `"partial"`**:
     - `draw.sketch`: map surviving rendered points back to immutable `sketchViewBox(element)` via `(x * viewBox.width / box.width, y * viewBox.height / box.height)` preserving interpolated `pressure`; join surviving runs into `stroke.points` with `break: true` on each subsequent run's first point while keeping existing `stroke.id` (or drop stroke if 0 runs survive). Before emitting `updateSemantic`, check `nextTotalPoints <= Math.max(MAX_SKETCH_POINTS, currentTotalPoints)` — if exceeded, reject that stroke's cut atomically (`rejected: "capacity"`, clear message) with 0 mutating commands for that sketch.
     - Standalone `draw.freehand` (`FH-D02` + `FH-D10`):
       - When dashed (`pattern = resolvedStrokeDashArray(style)`, `cycle > 0`), compute each survivor's style with `strokeDashOffset: phasePreservedDashOffset(style.strokeDashOffset ?? 0, run.sStart, cycle)`.
       - `0` surviving runs -> `{ type: "deleteElements", ids: [element.id] }`.
       - `1` surviving run -> compute `subBox` in original unrotated frame, rotate `boxCenter(subBox)` around `boxCenter(oldBox)` by `+rotation` to compute `newBox` (preserving exact world position & `rotation`), normalize surviving points into `newBox`, preflight `<= MAX_PATH_POINTS`, and commit in place via `updateSemantic` + `updateVisual` on the **original `element.id`** (clearing `closed` if opened, keeping `brush`/`smoothing`/`streamline`, applying phase-preserved `strokeDashOffset` when dashed; NEVER calling `deleteElements`).
       - `K >= 2` surviving runs -> scan page elements for cascading referrers (`onReferenceDeleted === "cascade"`, e.g. `edge.generic` referencing `element.id`). If any exist, reject atomically (`rejected: "has-references"`, clear message) leaving stroke and edges untouched. Otherwise preflight `<= MAX_PATH_POINTS` per fragment, update `element.id` in place for run 0 (`updateSemantic` + `updateVisual`), and emit `createElement` commands for runs `1..K-1` with globally unique `newElementId()` ULIDs, adjacent fractional `index` keys, inherited brush/smoothing/streamline/style + per-run phase-preserved `strokeDashOffset`, updating any detaching container `frame`/`group` `memberIds` to include the newly inserted IDs.

## Pitfalls

- NEVER emit `{ type: "deleteElement", id }` — the valid `Command` union member at `packages/core/src/commands.ts:92` is `{ type: "deleteElements", ids: [id] }`.
- NEVER use `renderedWidth / 2` for `strokeCap === "square"` AABB expansion — oblique square-cap corners reach `(renderedWidth / 2) * Math.SQRT2` from the endpoint.
- NEVER delete original `element.id` on 1-run standalone partial erasure (`FH-D10`), and NEVER use snapshot-local IDs like `stroke-1` (`FH-D07`).
- On misses (butt cap, dash gap, even-odd hole, distant strokes), return `commands: []`, `erasedCount: 0` so applying results never pushes an empty undo entry.

## Tests (input -> expected) in `packages/core/src/freehand/eraser.test.ts`

- Anisotropic `4x`/`0.25x` stretched `draw.sketch` -> circular rendered hit/miss on both axes, surviving points roundtrip accurately into immutable `sketchViewBox` with `SketchPoint.break: true` under original `stroke.id`.
- Oblique square-cap open solid `draw.freehand` `(0,0)->(100,100), w=4, strokeCap:"square"` -> `planEraseSegment` at `(0,-2.6), r=0.1` hits in BOTH `"stroke"` and `"partial"` modes (never early-rejected by AABB).
- Open unpressured undashed `draw.freehand` `(0,0)->(100,0), w=4`: `strokeCap:"butt"` at `(-2,0), r=1` -> 0 commands & unchanged undo history in both modes; positive `strokeCap:"round"` control -> hits in both modes.
- Tapered pen AND brushless legacy `draw.freehand` `(0,0,p=0)->(10,0,p=1), w=10` via `planEraseSegment`: `(5,6.1), r=1` hits in both modes; `(5,6.4), r=1` returns 0 commands in both modes.
- Dashed butt-capped `(0,0)->(100,0), w=4, [10,30]` via `planEraseSegment`: gap `(25,0), r=2` -> 0 commands & unchanged undo in both modes; partial `(5,0), r=2` -> `[0,3]` (`strokeDashOffset: 0`) + `[7,100]` (`strokeDashOffset: 7`) with downstream `dashPolyline` spans `[7,10]`, `[40,50]`, `[80,90]` identical and 1-step undo restoring original; whole-stroke `(5,0), r=2` -> deletes stroke.
- Dashed dot pattern `[0,20]` (`FH-S985-ZERO-LENGTH-DASH`) via `planEraseSegment`: round/square at `(40,0), r=0.25` erases whole stroke in `"stroke"` mode and removes only the `x=40` dot in `"partial"` mode with phase-preserved `strokeDashOffset` keeping `x=20` and `x=60`; butt at `(40,0), r=0.25` returns 0 commands.
- Closed figure-8 `(0,0),(100,100),(0,100),(100,0), p=0.5, w=20` via `planEraseSegment`: `(50,50), r=1` -> 0 commands & unchanged undo in both modes; `(25,25), r=1` and `(60,50), r=1` -> erase in both modes.
- Connected standalone `draw.freehand` with attached `edge.generic` (`FH-D10`): 1-run trim -> keeps original `id` + edge, 1-step undo restores; multi-run split -> `rejected: "has-references"`, 0 commands, stroke + edge untouched; disconnected multi-run split -> keeps original `id` on run 0 + globally unique ULIDs on extra runs.
- Rotated & resized standalone `draw.freehand` partial split preserves world position & rotation; `MAX_SKETCH_POINTS` overflow partial split returns `rejected: "capacity"` with 0 commands; locked/hidden elements skipped.

## Acceptance criteria

- Every `planEraseSegment` acceptance regression above passes alongside all `05a`/`05b` unit tests in `packages/core/src/freehand/eraser.test.ts` with strictly linear O(N) work, `noUncheckedIndexedAccess`-safe typing, and zero Biome issues.

## Verification

- `bunx biome check packages/core/src/freehand/eraser.ts packages/core/src/freehand/eraser.test.ts && bun test packages/core/src/freehand/eraser.test.ts`

## Amendment 2026-11-29 (blocked-wave-scope-or-contract, round 1)

- **Blocker resolved**: Wave 4 worker blocked on `implementation-dependency` because `freehand-05b-eraser-pressure` appeared in active `dependsOn` while the worker observed `fanoutItem.acceptedPlanIds` lacking it (even though `freehand-05b-eraser-pressure` had already passed Wave 3 integration review and landed in the working tree).
- **Decision**: Promoted the 5 accepted Wave 1-3 s985 plans (`freehand-05a-eraser-caps-dash`, `freehand-12-ui-views-toolbar`, `freehand-13-ui-inspector`, `freehand-15a-ui-toolbar-pages`, `freehand-05b-eraser-pressure`) into `acceptedDependencies` in `impl-plans/active/freehand-s985-dispatch.json` and removed them from active `plans[]`. Set `freehand-05c-eraser-planner` to amended Wave 1 with `dependsOn: []`.
- **Scope & contract**: Unchanged. `planId`, `writePaths`, `sharedPaths`, `artifactRoots`, acceptance criteria, and verification remain identical; `freehand-05b-eraser-pressure` is already satisfied in the amended checkpoint baseline (`packages/core/src/freehand/eraser.ts` sha256 `c62f5612b740681d7e384ba0644c488be35c981bf4f59f2e8c0357e5e9c7190e`, 34/34 tests passing).

## Progress

2026-11-29: Dependency admission and design alignment checked; the planner and its acceptance regressions remain pending. Baseline `bunx biome check packages/core/src/freehand/eraser.ts packages/core/src/freehand/eraser.test.ts` exited 0; `bun test packages/core/src/freehand/eraser.test.ts` exited 0 with 34 passed and 0 failed. Logs: `tmp/freehand-s985/freehand-05c-eraser-planner/baseline-biome.log` and `baseline-test.log`. Plan fresh-read hash before this update: `0c8a23e6e83b68182f4970f32390d197ef3657be`.
