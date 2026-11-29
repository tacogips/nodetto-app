# Plan: fp-core-shapes-geo

- Wave 3; `dependsOn`: `["fp-ir-registry", "fp-core-scale-room", "fp-core-walls-openings"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Section 4.6
- Writes: `impl-plans/active/fp-core-shapes-geo.md`, `packages/core/src/floorplan/geometry.ts`, `packages/core/src/shapes/floorplan.ts`, `packages/core/src/shapes/index.ts`, `packages/core/src/shape-util.ts`, `packages/core/src/hit-test.ts`, `packages/core/src/shapes/floorplan.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Provide shared floorplan semantic anchor/translation helpers (`geometry.ts`), wire `ShapeContext.page?(pageId)` in `shape-util.ts` / `hit-test.ts`, and register `floorplanShapeUtils` for all 10 `floorplan.*` element types in `createDefaultRegistry()`.

## Non-Goals

- Do not edit `packages/core/src/editor/transform.ts`, `commands.ts`, or `index.ts` (owned by `fp-core-commands-barrel`).
- Do not edit `packages/core/src/svg-export/*` (owned by `fp-core-svg-export`).

## Target Files & Contracts

1. `packages/core/src/floorplan/geometry.ts`:
   - Export `floorplanAnchorMm(element: Element, resolve: (id: ElementId) => Element | undefined): FloorplanPointMm | null` (`start` for `wall`/`dimension`/`grid_axis`, `polygon[0]` for `room`, `origin` for `stair`/`fixture`/`annotation`, `center` for `column`, world start-edge point along host wall for hosted `door`/`window`, `null` for unhosted `door`/`window`).
   - Export `translateFloorplanSemantic(element: Element, dxMm: number, dyMm: number): unknown` (clamping all translated integer-mm coordinates to `±FLOORPLAN_MAX_COORD_MM`, preserving `startJunctionWallId` / `endJunctionWallId` for caller validation).
   - Export `floorplanElementBoundsCanvas(element: Element, ratio: number, resolve: (id: ElementId) => Element | undefined): Box`.
2. `packages/core/src/shape-util.ts` & `packages/core/src/hit-test.ts`:
   - Add optional `readonly page?: (pageId: PageId) => Page | undefined` to `ShapeContext` and supply `(pageId) => store.getPage(pageId)` in `createShapeContext` (`hit-test.ts:61`).
3. `packages/core/src/shapes/floorplan.ts` (imitate `packages/core/src/shapes/pcb.ts` and `packages/core/src/shapes/breadboard.ts`):
   - Export `floorplanShapeUtils` covering all 10 `floorplan.*` element types: bounds and hit-testing convert integer-mm semantics through `resolveFloorplanScale(context.page?.(element.page))`; `stair`, `column`, `fixture`, and `annotation` honor `visual.rotation`; `room` hit-tests via `pointInPolygonMm`.
4. `packages/core/src/shapes/index.ts`:
   - Register `...floorplanShapeUtils` inside `createDefaultRegistry()`.
5. `packages/core/src/shapes/floorplan.test.ts`:
   - Bounds at `1:50` and `1:100`, hosted door/window world bounds, hit-testing for walls/rooms/rotated fixtures, and semantic translation clamping tests.

## Pitfalls & What Not To Do

- Every `floorplan.*` `ShapeUtil.defaultSemantic()` MUST pass `validateDocument` (valid integer-mm defaults within IR bounds, omitting optional `hostWallId`, `startJunctionWallId`, and `endJunctionWallId`), because `apps/cli/src/edit/label-field.test.ts:35-67` instantiates every registered `ELEMENT_TYPES` entry via `defaultSemantic()`.
- Always fall back to `FLOORPLAN_DEFAULT_SCALE` (`1:50`) when `context.page` is omitted so existing callers constructing minimal `ShapeContext` stay compatible.
- `floorplan.door` / `floorplan.window` without a resolvable same-page `hostWallId` must fall back cleanly to `visual.x`/`visual.y` bounds without throwing.
- Type all indexed reads for `noUncheckedIndexedAccess`.

## Test Cases (`packages/core/src/shapes/floorplan.test.ts`)

- Wall `(0,0)->(4000,0)` bounds equal width `320` canvas units at `1:50` and `160` at `1:100`.
- Hosted door at `offsetMm: 1000, widthMm: 900` on wall `(0,0)->(4000,0)` hits inside `[1000, 1900]` and misses outside; unhosted door uses `visual.x`/`visual.y`.
- Rotated `stair`/`column`/`fixture`/`annotation` bounds expand accurately with `visual.rotation`.
- `translateFloorplanSemantic` shifts all points by integer `(dxMm, dyMm)` and clamps within `±1_000_000` mm.

## Acceptance Criteria

- All 10 `floorplan.*` ShapeUtils are registered in `createDefaultRegistry()`, scale-aware via `ShapeContext.page`, and tested.

## Verification

- `bun test packages/core/src/shapes/floorplan.test.ts` (must exit 0).
- `bunx biome check packages/core/src/floorplan/geometry.ts packages/core/src/shapes/floorplan.ts packages/core/src/shapes/index.ts packages/core/src/shape-util.ts packages/core/src/hit-test.ts packages/core/src/shapes/floorplan.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
