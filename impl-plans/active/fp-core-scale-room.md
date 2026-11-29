# Plan: fp-core-scale-room

- Wave 2; `dependsOn`: `["fp-ir-types"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 4.1, 4.4, 9 (`fp-core-scale-room`)
- Writes: `impl-plans/active/fp-core-scale-room.md`, `packages/core/src/floorplan/scale.ts`, `packages/core/src/floorplan/room.ts`, `packages/core/src/floorplan/scale.test.ts`, `packages/core/src/floorplan/room.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Implement metric scale conversion helpers (`scale.ts`) and exact integer shoelace + `O(V log V)` Shamos-Hoey simple-polygon room validity/area helpers (`room.ts`) with zero dependencies and pure safe-integer arithmetic for native CLI performance.

## Non-Goals

- Do not touch `packages/core/src/index.ts` (owned by `fp-core-commands-barrel`) or `lint.ts` (owned by `fp-core-lint`).
- Do not add dependencies, DOM/Node APIs, or `BigInt` in hot paths.

## Target Files & Contracts

1. `packages/core/src/floorplan/scale.ts`:
   - Export `FLOORPLAN_PAPER_UNITS_PER_MM = 4`, `resolveFloorplanScale(page?: Pick<Page, "floorplanScale">): Required<FloorplanScale>`, `mmToCanvas(mm: number, ratio: number): number`, `mmToCanvasCenti(mm: number, ratio: number): number` (`ratio <= 0 ? 0 : Math.floor((mm * 400) / ratio)`), `canvasToMm(units: number, ratio: number): number`, `pointMmToCanvas(p: FloorplanPointMm, ratio: number): { x: number; y: number }`, `pointCanvasToMm(p: { x: number; y: number }, ratio: number): FloorplanPointMm`, `formatLengthMm(mm: number, unit: FloorplanUnit): string`, `formatAreaMm2(areaMm2: number, unit: "m2" | "sqft"): string`.
2. `packages/core/src/floorplan/room.ts`:
   - Export `shoelaceDoubled(polygon: readonly FloorplanPointMm[]): number` (exact cyclic sum, `0` when `< 3`, kept pure for formal conformance).
   - Export `isSimplePolygonMm(polygon: readonly FloorplanPointMm[]): boolean`: `O(V)` pre-checks (`length >= 3`, `shoelaceDoubled !== 0`, pairwise-distinct vertices via `"${x},${y}"` `Set`) + `O(V log V)` Shamos-Hoey sweep using one unified `forbiddenIntersection(e1, e2)` across Phase 1 (insert), Phase 2 (vertical edges at `x`), and Phase 3 (pre-deletion `e` vs `pred`/`succ` and post-deletion `pred` vs `succ`), balanced BST with direct node handles `nodeOfEdge[edgeIndex]` and safe-integer quotient-remainder `y_e(x)` comparison (`r1 * dx2` vs `r2 * dx1 <= 4e12`).
   - Export `RoomValidityResult` (`{ valid: true; areaMm2: number } | { valid: false; reason: "unclosed" | "too-few-vertices" | "zero-area" | "self-intersecting" }`), `roomValidity(room: FloorplanRoomSemantic): RoomValidityResult`, `roomAreaMm2`, `roomPerimeterMm`, `polygonCentroidMm`, `pointInPolygonMm`.
3. `packages/core/src/floorplan/scale.test.ts` & `room.test.ts`: comprehensive unit and complexity regression tests.

## Pitfalls & What Not To Do

- Adjacent edges sharing a single vertex MUST return `false` from `forbiddenIntersection(e1, e2)` across ALL 3 sweep phases (rejecting only 180-degree collinear foldback overlap), so valid triangles with shared right endpoints are never rejected.
- Never replace the Shamos-Hoey BST with an all-pairs active-list scan (would be quadratic on the 510-vertex serpentine polygon).
- Type all indexed reads for `noUncheckedIndexedAccess`.

## Test Cases (`scale.test.ts`, `room.test.ts`)

- Scale: `1:50` (`1000 mm -> 80`), `1:100` (`1000 mm -> 40`), `ratio <= 0 -> 0`, `mmToCanvasCenti` matches `Math.floor((mm * 400) / ratio)`, `formatLengthMm`/`formatAreaMm2` formatting.
- Closed triangle `(0,0),(1000,1000),(2000,0)` in BOTH CW and CCW windings -> `valid: true`, `areaMm2: 1_000_000`.
- Valid 510-vertex serpentine boundary (`y = 10*i`, `i = 0..253`, alternating `(0,y)<->(4000,y)`, closed via `(-100,2530)` and `(-100,0)`) -> `valid: true`, `areaMm2: 5_333_000`, completing in `O(V log V)` without quadratic pair checks.
- Valid concave L-room in CW/CCW -> exact area; bowtie `(0,0),(4000,4000),(0,4000),(2000,0)` -> `{ valid: false, reason: "self-intersecting" }` while `shoelaceDoubled` returns `8_000_000`.
- Degeneracies: unclosed (`closed: false`), `< 3` vertices, collinear zero-area, duplicate vertex, non-adjacent T-touch, 180-degree foldback, overlapping vertical edges -> all invalid.

## Acceptance Criteria

- Exact scale math and `O(V log V)` Shamos-Hoey room validity match Design Sections 4.1 and 4.4 with all regression tests passing.

## Verification

- `bun test packages/core/src/floorplan/scale.test.ts packages/core/src/floorplan/room.test.ts` (must exit 0).
- `bunx biome check packages/core/src/floorplan/scale.ts packages/core/src/floorplan/room.ts packages/core/src/floorplan/scale.test.ts packages/core/src/floorplan/room.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
