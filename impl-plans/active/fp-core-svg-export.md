# Plan: fp-core-svg-export

- Wave 4; `dependsOn`: `["fp-core-shapes-geo"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 4.2, 4.4, 4.6 (SVG export)
- Writes: `impl-plans/active/fp-core-svg-export.md`, `packages/core/src/floorplan/render.ts`, `packages/core/src/svg-export/shapes.ts`, `packages/core/src/svg-export/document.ts`, `packages/core/src/svg-export/floorplan.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Implement the first-principles architectural SVG renderer for all 10 `floorplan.*` element types plus wall junction caps (`render.ts`) parameterized by `SvgTheme`, and wire it into `svg-export/shapes.ts` and `svg-export/document.ts` with one-pass `O(W + J log K)` pre-indexing.

## Non-Goals

- Do not touch `packages/core/src/index.ts` (owned by `fp-core-commands-barrel`) or `apps/cli/src/capture-artwork.ts` (owned by `fp-cli-lint-capture`).
- Do not copy third-party architectural symbols or add dependencies; draw all symbols from first principles.

## Target Files & Contracts

1. `packages/core/src/floorplan/render.ts` (imitate `packages/core/src/svg-export/pcb-shapes.ts` and `packages/core/src/svg-export/theme.ts`):
   - Export `FloorplanRenderIndex` (`{ readonly ratio: number; readonly cutIntervalsByWall: ReadonlyMap<ElementId, readonly IntervalMm[]>; readonly junctionCaps: readonly WallJunctionCap[] }`), `buildFloorplanRenderIndex(pageElements, ratio): FloorplanRenderIndex` (single linear pass pre-indexing hosted openings per wall via `wallCutIntervals` and calling `wallJunctionCaps` once).
   - Export `renderFloorplanShape(element, theme: SvgTheme, index: FloorplanRenderIndex, resolve): string` and `renderFloorplanJunctions(index: FloorplanRenderIndex, theme: SvgTheme): string`:
     - **Walls**: architectural cut outline (`1.8` exterior/structural, `1.2` interior/partition), fill from `theme.ink`/`theme.line`, split along `wallSolidSegments`.
     - **Doors**: jamb ticks, leaf at `swingAngleDeg`, swing arc for all 7 `swing` kinds.
     - **Windows**: sill lines, jamb ticks, double/triple glazing lines for all 5 `kind` values.
     - **Rooms**: subtle finish tint/hatch, room name, and area label (`formatAreaMm2`) at `polygonCentroidMm` ONLY when `roomValidity(room).valid && room.showArea !== false` (suppress usable-area label for invalid/self-crossing rooms while keeping outline and name visible).
     - **Stairs**, **Columns**, **Fixtures** (all 14 `FloorplanFixtureKind` first-principles symbols), **Dimensions** (witness lines, 45-deg slash ticks, formatted metric label), **Grid axes** (`stroke-dasharray="10 4 2 4"` + bubbles), **Annotations** (north arrow, elevation, section-cut, callout, level-marker).
2. `packages/core/src/svg-export/shapes.ts` & `packages/core/src/svg-export/document.ts`:
   - Build `FloorplanRenderIndex` once per `floorplan` page in `document.ts`, render all `floorplan.*` shapes via `renderFloorplanShape` in `shapes.ts`, and emit `renderFloorplanJunctions` cleanly on top of walls without bridging hosted opening cuts.
3. `packages/core/src/svg-export/floorplan.test.ts`:
   - SVG export tests covering all 10 element types, wall opening cuts, L-corner and authored interior T-junction caps, valid vs self-crossing room area label suppression, and light vs dark `SvgTheme` tokens.

## Pitfalls & What Not To Do

- Never call `wallJunctionCaps` or `wallCutIntervals` inside the per-element loop (would be `O(N^2)` in native CLI); compute `buildFloorplanRenderIndex` ONCE per page.
- Escape all user labels (`name`, `label`, `labelOverride`) via existing SVG markup escaping helpers.
- Type all indexed reads for `noUncheckedIndexedAccess`.

## Test Cases (`packages/core/src/svg-export/floorplan.test.ts`)

- Full floorplan page with all 10 types exports valid SVG containing door swing arc, glazing lines, cut solid wall segments, authored T-junction cap, dimension ticks, grid bubble, and room area label (`"12.00 m²"`).
- Self-crossing room renders outline + room name without any `"m²"` / `"sq ft"` area label.
- Dark `SvgTheme` uses dark stroke/surface colors; non-floorplan pages export unchanged.

## Acceptance Criteria

- All 10 `floorplan.*` types and L/T junctions render cleanly in both light and dark SVG export with `O(N)` per-page pre-indexing.

## Verification

- `bun test packages/core/src/svg-export/floorplan.test.ts` (must exit 0).
- `bunx biome check packages/core/src/floorplan/render.ts packages/core/src/svg-export/shapes.ts packages/core/src/svg-export/document.ts packages/core/src/svg-export/floorplan.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
