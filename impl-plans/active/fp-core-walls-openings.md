# Plan: fp-core-walls-openings

- Wave 2; `dependsOn`: `["fp-ir-types"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 4.2, 4.3, 9 (`fp-core-walls-openings`)
- Writes: `impl-plans/active/fp-core-walls-openings.md`, `packages/core/src/floorplan/walls.ts`, `packages/core/src/floorplan/openings.ts`, `packages/core/src/floorplan/walls.test.ts`, `packages/core/src/floorplan/openings.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Implement exact integer-mm wall geometry, `O(W)` snapping returning authored trunk IDs, strictly `O(W + J log K)` junction cap resolution via authored `startJunctionWallId`/`endJunctionWallId`, and hosted opening clamping/wall-cut interval math.

## Non-Goals

- Do not touch `packages/core/src/index.ts` (owned by `fp-core-commands-barrel`) or `lint.ts` (owned by `fp-core-lint`).
- Never perform a render-time spatial or all-pairs geometric search for interior T-junctions; resolve authored trunk IDs via `wallById.get(trunkId)` in `O(1)`.

## Target Files & Contracts

1. `packages/core/src/floorplan/walls.ts`:
   - Export `T_JUNCTION_TOLERANCE_MM = 2`, `FloorplanWallEntry` (`{ readonly id: ElementId; readonly start: FloorplanPointMm; readonly end: FloorplanPointMm; readonly thicknessMm: number; readonly startJunctionWallId?: ElementId; readonly endJunctionWallId?: ElementId }`), `SnapResult` (`{ readonly point: FloorplanPointMm; readonly snapKind: "endpoint" | "interior" | "grid"; readonly junctionWallId?: ElementId }`), `WallJunctionCap`.
   - Export `wallLengthMm(start, end): number` (`Math.floor(Math.sqrt(dx * dx + dy * dy))`).
   - Export `isInteriorJunctionContact(point, trunk): { readonly sMm: number; readonly crossAbs: number } | null`: `O(1)` exact safe-integer check (`L >= 2`, `1 <= sMm <= L - 1`, `crossAbs <= 2 * L`, zero floating-point pruning margin).
   - Export `snapPointMm(point, walls, gridMm, snapRadiusMm = 150): SnapResult`: single `O(W)` pass (1: nearest endpoint within `snapRadiusMm`, ties `(distSq, id, endpointIndex)`; 2: nearest interior projection rounded to integer mm satisfying `isInteriorJunctionContact(rounded, wall) !== null`, ties `(distSq, id)`, setting `junctionWallId`; 3: grid snap).
   - Export `projectPointOntoWallMm(point, wall): number` (integer projection along wall for opening slides).
   - Export `wallJunctionCaps(walls, cutIntervalsByWall): readonly WallJunctionCap[]`: `O(W)` L-corner map + `O(W)` `wallById` lookup for `startJunctionWallId`/`endJunctionWallId` verified by `isInteriorJunctionContact`, with `O(log K)` binary search over sorted disjoint `cutIntervalsByWall.get(trunk.id)` suppressing caps inside cuts and clipping `[sMm - branchHalfThickness, sMm + branchHalfThickness]` outside adjacent cuts. Export optional instrumentation counter or keep pure check count testable.
2. `packages/core/src/floorplan/openings.ts`:
   - Export `OpeningInput`, `IntervalMm`, `clampOpening(wallLengthMm, op): IntervalMm | null`, `wallCutIntervals(wallLengthMm, openings): IntervalMm[]`, `wallSolidSegments(wallLengthMm, cuts): IntervalMm[]`, `openingWorldPose(wall, opening)`.
3. `packages/core/src/floorplan/walls.test.ts` & `openings.test.ts`: full regression suite.

## Pitfalls & What Not To Do

- Do not add any floating-point slack to `isInteriorJunctionContact` (`crossAbs <= 2 * L` exact integer comparison).
- Always keep wall IDs and hosted `offsetMm` values untouched; never split walls to create junctions.
- Type all indexed reads for `noUncheckedIndexedAccess`.

## Test Cases (`walls.test.ts`, `openings.test.ts`)

- L-corner at shared endpoint; L-corner suppressed when hosted cut touches `0` or `L`.
- Interior T-junction via `snapPointMm` -> `endJunctionWallId` -> `wallJunctionCaps`, including rounded diagonal `(0,999)->(2000,1000)` + `(1200,3000)->(1200,1000)` (`sMm = 1200`, `crossAbs = 800 <= 4000`).
- `250`-wall (`n=125`) and `500`-wall (`n=250`) near-tolerance fixtures (`(-a,1)->(a,3)` with `a=900000+i` and `(x,-100)->(x,0)` for `x=1..n`) -> `0` junctions, `<= 2W` `O(1)` checks, `<= 2.0x` work growth on doubling.
- `250`- and `500`-wall overlapping-AABB fixtures, `250x250` crossing grid, `500`-wall collinear stack `(i,0)->(10000+i,0)`, `500`-wall spaced parallel stack -> strictly `O(W)` work (`<= 2.0x` growth).
- Stale/out-of-tolerance or missing `startJunctionWallId`/`endJunctionWallId` emits 0 caps without throwing.
- Hosted opening cut at T-junction suppresses fill when `sMm` is inside a cut and clips patch span when adjacent to a cut; `clampOpening` / `wallCutIntervals` / `wallSolidSegments` cover extreme offsets `±10_000_000` and `wallLengthMm = 2_828_427`.

## Acceptance Criteria

- Strictly `O(W + J log K)` junction caps and exact opening cut intervals pass all regression tests with zero dependencies.

## Verification

- `bun test packages/core/src/floorplan/walls.test.ts packages/core/src/floorplan/openings.test.ts` (must exit 0).
- `bunx biome check packages/core/src/floorplan/walls.ts packages/core/src/floorplan/openings.ts packages/core/src/floorplan/walls.test.ts packages/core/src/floorplan/openings.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
