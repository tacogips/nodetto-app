# freehand-05-core-eraser — Rendered-Metric Eraser Engine (Whole-Stroke, Partial Split, Dash Phase, Even-Odd Holes, Reference Safety)

- Wave: 1 (continuation s984; prior Wave 4) | `dependsOn`: none (accepted dependency `freehand-04b-core-sketch` landed at `7b486d5`) | Design: `design-docs/specs/design-freehand.md` (Sections 3, 5.4, FH-D02, FH-D07, FH-D10)
- Owned source/tests: `packages/core/src/freehand/eraser.ts` (new), `packages/core/src/freehand/eraser.test.ts` (new)
- Plan file: `impl-plans/active/freehand-05-core-eraser.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Implement the pure-TS O(N) rendered-metric stroke eraser planner (`planEraseSegment`, `splitRunByEraser`) supporting both `"stroke"` and `"partial"` modes across standalone `draw.freehand` and `draw.sketch`, with renderer-equivalent variable-width outline coverage, bounded painted-dash coverage + per-survivor dash-phase preservation, O(N) even-odd hole gating, atomic capacity preflight, and connected-edge reference safety.
Non-goals: do not edit `freehand-gesture.ts` or `packages/core/src/index.ts` (owned by Wave 5 `freehand-09-core-gesture-collab`); do not touch `pressure-stroke.ts` or `stroke-dash.ts`.

## Changes

1. `packages/core/src/freehand/eraser.ts` (new; imitate `packages/core/src/pressure-stroke.ts` and `packages/core/src/stroke-dash.ts`):
   - Export `EraserMode = "stroke" | "partial"`, `EraserStrokeSegment`, `ErasePlanResult { commands, erasedCount, rejected?: "capacity" | "has-references", message? }`, `MAX_DASH_ENUM_CYCLES = 64`, `planEraseSegment(editor, segment, options)`, and `splitRunByEraser(...)`.
   - **Unrotated box-rendered space**: map `(from, to)` by `-rotation` around `boxCenter(box)` minus `(box.x, box.y)`; never transform `eraser.radius` into viewBox coordinates.
   - **AABB early reject**: expand the centerline AABB conservatively by `R + maxInkRadius` before early rejection (`maxInkRadius = renderedWidth * 0.9` for pressured pen/legacy, `renderedWidth * 0.59` for pressured marker, `r * Math.SQRT2` — or tighter bounds including square-cap corners — for uniform/dashed `strokeCap: "square"` so oblique square-cap corners are never culled, and `r = renderedWidth / 2` for uniform `round`/`butt`/highlighter); untouched misses are NEVER flattened or rewritten.
   - **One-point strokes**: respect effective cap `style?.strokeCap ?? "round"` (`butt` on open uniform stroke -> empty/miss; `square` -> `2r x 2r` box; `round` default / pressured -> `pointToSegDist(p0, E) <= R + r_0`); removed on hit, untouched on miss.
   - **Uniform solid / highlighter** (`cap = style?.strokeCap ?? "round"`): closed strokes and default `"round"`-capped open strokes use the exact closed-form quadratic capsule `dist(E, A + t(B - A)) <= r + R` fast path; open `"butt"`/`"square"` strokes enforce cap-aware oriented-strip endpoint coverage at open stroke ends (`butt`: flush at `[0, L]` with zero overhang; `square`: extended axially by `r`) while keeping interior joint coverage, identically across `"stroke"` and `"partial"` modes.
   - **Dashed uniform strokes** (`pattern = resolvedStrokeDashArray(style)`):
     - Track cumulative arc length `s_0` in O(N); solve cap-specific continuous axial window `[t_lo, t_hi]` (`round`: capsule `<= r + R`; `butt`: oriented strip `|perp| <= r` within `R`; `square`: strip extended by `r`).
     - Compute actual enumeration window `[enumLo, enumHi]` BEFORE checking `MAX_DASH_ENUM_CYCLES`: `[s_lo, s_hi]` for `round`/`butt`, `[max(s_0, s_lo - r), min(s_1, s_hi + r)]` for `square`.
     - Enforce `enumCycles = (enumHi - enumLo) / cycle` (`<= (MAX_DASH_ENUM_CYCLES + 2) * (pattern.length / 2)` checks, exposed via optional `stats?: { dashChecks: number }`): when `(s_hi - s_lo) >= cycle` and `enumCycles > 64`, emit `[t_lo, t_hi]` in O(1); when `(s_hi - s_lo) < cycle` and `enumCycles > 64` (dense `square` tangency), test only nearest 3 cycles `k_mid - 1..k_mid + 1` and preserve stroke if no hit established.
     - Cut ONLY the eraser's axial intersection with each hit painted dash (`[max(t_lo, u_a), min(t_hi, u_b)]`, never the full dash).
   - **Variable-width pressure strokes**: match `freehandGeometry`/`sketchGeometry` rendered dispatch (`brush !== "highlighter" && hasPressure && !dashed`, including undashed legacy brushless `draw.freehand` strokes with `brush === undefined` as well as `"pen"` and `"marker"`, using `pressureRangeForBrush(brush)`) and consume shared `pressureStrokeGeometry(...)` (`samples`, `left`, `right`, `closed`).
     - O(N) `fill-rule="evenodd"` painted-region gate (`isInPaintedOutline(P)`: `evenOddRayCast(P, P_left) !== evenOddRayCast(P, P_right)` for closed; `evenOddRayCast(P, P_open) !== inHalfDisk(P, H_start) !== inHalfDisk(P, H_end)` for open) + O(N) rendered outline edges (`L_i`, `R_i`, exterior semicircular arcs `arc_start`/`arc_end` — NEVER full endpoint disks or interior seams). Reject with 0 commands in both modes if `!paintedFrom && !paintedTo && !hitsPaintedBoundary`.
     - Per-segment `[t_lo, t_hi]` in O(1) using `Q_i`, `L_i`, `R_i`, exterior arcs, and painted endpoints.
   - **Commit rules**:
     - `draw.sketch` partial split: map surviving points back to `viewBox`, join runs with `SketchPoint.break: true` under existing `stroke.id`, preflight `nextTotalPoints <= Math.max(MAX_SKETCH_POINTS, currentTotalPoints)` (`rejected: "capacity"`).
     - Standalone `draw.freehand` partial split (`FH-D02` + `FH-D10`): track `s_start` per run; compute phase-preserved `strokeDashOffset = ((oldOffset + s_start) % cycle + cycle) % cycle` when dashed (split non-divisible closed dashed strokes at `s = 0` seam instead of rephasing). `0` runs -> `{ type: "deleteElements", ids: [id] }` (citing `packages/core/src/commands.ts:92` and `packages/core/src/freehand/actions.ts:330`); `1` run -> in-place `updateSemantic` + `updateVisual` keeping `element.id`; `K >= 2` runs -> preflight cascading referrers (`onReferenceDeleted === "cascade"`), reject atomically with `rejected: "has-references"` if any exist, else update `element.id` in place for run 0 + insert `K - 1` runs with `newElementId()` ULIDs (updating detaching container `memberIds`).

## Pitfalls

- NEVER test full endpoint disks, NEVER test interior diameters/seams inside even-odd holes, and NEVER expand `[s_lo, s_hi]` by `r + R` for `round`/`butt` dash enumeration.
- NEVER emit a non-existent `deleteElement` command type; use `{ type: "deleteElements", ids: [id] }` (`packages/core/src/commands.ts:92`).
- NEVER delete original `element.id` on 1-run standalone partial erasure (`FH-D10`), and NEVER generate snapshot-local IDs like `stroke-1` (`FH-D07`).
- **Wave-4 WIP test reconciliation (`FH-DR-02` / `FH-P5-02`)**: the partial Wave-4 test at `packages/core/src/freehand/eraser.test.ts:139-155` invoked `splitRunByEraser` on `[{x:0,y:0,pressure:0},{x:20,y:0,pressure:1}]` with `{ strokeWidth: 4 }` (`brush` undefined, undashed) and asserted uniform-capsule cut pressures `0.3` and `0.7` before `FH-DR-02` brushless variable-width pressure dispatch existed. Reconcile without losing coverage by passing `brush: "highlighter"` on that uniform-capsule pressure-interpolation test (preserving exact `0.3`/`0.7` cut pressures) AND adding a variable-width pressured cut-boundary pressure-interpolation test (brushless legacy / `"pen"` at `(10, 0), r = 2` -> bilinear slice bounds `[0.4, 0.6]`, cut pressures `~0.4`/`0.6`).

## Tests (input -> expected) in `packages/core/src/freehand/eraser.test.ts`

- Anisotropic `4x`/`0.25x` stretched sketch -> circular rendered hit/miss on both axes.
- Tapered pen AND brushless legacy `draw.freehand` (`brush === undefined`, no dash) `(0,0,p=0)->(10,0,p=1), w=10`: `(5,6.1), r=1` -> hit in both `"stroke"` and `"partial"` modes; `(5,6.4), r=1` -> untouched miss (0 commands) in both modes.
- Cap-aware open unpressured undashed solid `draw.freehand` `(0,0)->(100,0), w=4`: `strokeCap: "butt"` at `(-2,0), r=1` -> untouched miss (0 commands, unchanged undo history) in both `"stroke"` and `"partial"` modes; matching positive `strokeCap: "round"` control at `(-2,0), r=1` -> hit in both modes.
- Oblique square-cap open unpressured undashed solid `draw.freehand` `(0,0)->(100,100), w=4, strokeCap: "square"`: `planEraseSegment` at `(0,-2.6), r=0.1` -> hit in both `"stroke"` and `"partial"` modes (never early-rejected by AABB).
- Interior-joint 3-point pen `(0,0,p=0)->(20,0,p=1)->(20,20,p=0), w=10`: `(20,-7), r=1` -> untouched miss; smoothed mitered edge -> hit in both modes.
- Butt-capped dashed `(0,0)->(100,0), w=4, [10,30]`: `(25,0), r=2` -> untouched miss + unchanged undo in both modes; partial `(5,0), r=2` -> `[0,3]` (`offset=0`) + `[7,100]` (`offset=7`), downstream `[7,10]`, `[40,50]`, `[80,90]` identical via `dashPolyline`, 1-step undo restores original; whole-stroke `(5,0), r=2` -> deletes stroke.
- Dense tangency `[0.000001, 0.000001], w=4`, `(50,3), r=1` across `round`/`butt`/`square` -> `stats.dashChecks <= (MAX_DASH_ENUM_CYCLES + 2) * 1`.
- Closed figure-8 `(0,0),(100,100),(0,100),(100,0), p=0.5, w=20`: `(50,50), r=1` -> untouched miss + unchanged undo in both modes; `(25,25), r=1` and `(60,50), r=1` -> hit in both modes.
- Connected standalone `draw.freehand` with `edge.generic`: single-run trim -> keeps `id` + edge, 1-step undo restores; multi-run cut -> `rejected: "has-references"`, stroke + edge untouched; disconnected multi-run -> keeps `id` on run 0 + ULIDs on extra runs.
- Rotated & resized standalone stroke, 1-point stroke (cap-aware), uniform cut-boundary pressure interpolation (`brush: "highlighter"` preserving `0.3`/`0.7`) AND variable-width pressured cut-boundary pressure interpolation (brushless legacy / `"pen"` at `(10,0), r=2` -> `~0.4`/`0.6`), `MAX_SKETCH_POINTS` atomic capacity rejection.

## Acceptance criteria

- Every regression above passes in `eraser.test.ts` with strictly linear O(N) work and zero Biome issues.

## Verification

- `bunx biome check packages/core/src/freehand/eraser.ts packages/core/src/freehand/eraser.test.ts && bun test packages/core/src/freehand/eraser.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.

- 2026-11-28: Partial implementation only. Added pressure-preserving bounded cubic flattening and two focused tests. Fresh-read blob hashes: plan before `7500266e76fedbc36aa2a5d53c8b1b08eb628a0a`; eraser.ts before missing, after `b793e7e9dff6e4e3ffc7f1f9c86284cf1fd63077`; eraser.test.ts before missing, after `34ac5b70537fecfeb039260ed3a5bb32598f02a7`. `bunx biome check packages/core/src/freehand/eraser.ts packages/core/src/freehand/eraser.test.ts && bun test packages/core/src/freehand/eraser.test.ts` exited 0 (2 passed, 0 failed); scoped strict TypeScript check exited 0. The eraser planner, coverage, commands, and required acceptance regressions remain outstanding; this is not a completed plan. Evidence: `tmp/freehand-s983/freehand-05-core-eraser/`.

- 2026-11-28 continuation 1: Added exact capsule intersection and uniform solid splitting with survivor arc-length offsets; added four focused tests. Fresh-read hashes before/after: eraser.ts `b793e7e9dff6e4e3ffc7f1f9c86284cf1fd63077` / `2bf3a24c97b3bc2beca5dac8461e537f9fbff190`; eraser.test.ts `34ac5b70537fecfeb039260ed3a5bb32598f02a7` / `bec904c4aed4b1dfd4b0174f2f3e41b5a6d2ec8a`; plan before `b81f4027c9e2043e4903b3cd14b8747926255935` (after hash in continuation-progress-after.hash). Focused Biome and Bun gate exited 0 (6 passed, 0 failed); scoped strict TypeScript exited 0. The planner, pressure and dash coverage, closed-stroke behavior, reference safety, capacity preflight, and required acceptance regressions remain incomplete.

- 2026-11-28 continuation 2: Added solid closed-run seam joining and tests for closed survivor geometry and cut-boundary pressure interpolation. Fresh-read hashes before/after: eraser.ts `2bf3a24c97b3bc2beca5dac8461e537f9fbff190` / `3bd5dc6d83020abd12f5f2ef1623422047f29116`; eraser.test.ts `bec904c4aed4b1dfd4b0174f2f3e41b5a6d2ec8a` / `8cd96f024c82bb27cc58e46f3cf0f822d641531a`; plan before `cb2f84f03b1ec07580fcf7a1adf0a0268a2ba58b`, after recorded in `continuation2-progress-after.hash`. Focused Biome/Bun gate exited 0 (8 passed, 0 failed); scoped strict TypeScript exited 0. The planner, rendered pressure and dash coverage, reference safety, capacity preflight, and acceptance regressions remain incomplete.
