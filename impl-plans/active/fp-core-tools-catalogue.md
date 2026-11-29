# Plan: fp-core-tools-catalogue

- Wave 4; `dependsOn`: `["fp-ir-registry", "fp-core-shapes-geo"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 6 (Workspace & Shape Palette)
- Writes: `impl-plans/active/fp-core-tools-catalogue.md`, `packages/core/src/tools.ts`, `packages/core/src/shape-catalogue.ts`, `packages/core/src/shape-catalogue.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Add the 10 `Tool.Floorplan*` enum entries (`FLOORPLAN_TOOLS`) and `"floorplan"` shape-catalogue category in `@nodetto/core` so UI palettes, search, and CLI shape lookup resolve floorplan tools cleanly.

## Non-Goals

- Do not touch `packages/core/src/index.ts` (owned by `fp-core-commands-barrel`) or `packages/ui-solid/*` (owned by Wave 6 UI plans).
- Do not change existing `PCB_TOOLS`, `BPMN_TOOLS`, or `BREADBOARD_TOOLS` behavior.

## Target Files & Contracts

1. `packages/core/src/tools.ts` (imitate `PCB_TOOLS:280`, `PCB_CREATIONS`, and `creationFor:552`):
   - Add `Tool` entries: `FloorplanWall: "floorplan:wall"`, `FloorplanDoor: "floorplan:door"`, `FloorplanWindow: "floorplan:window"`, `FloorplanRoom: "floorplan:room"`, `FloorplanStair: "floorplan:stair"`, `FloorplanColumn: "floorplan:column"`, `FloorplanFixture: "floorplan:fixture"`, `FloorplanDimension: "floorplan:dimension"`, `FloorplanGridAxis: "floorplan:grid-axis"`, `FloorplanAnnotation: "floorplan:annotation"`.
   - Export `FLOORPLAN_TOOLS` (all 10), `FloorplanToolKind`, `FLOORPLAN_MULTI_POINT_TOOLS = [Tool.FloorplanWall, Tool.FloorplanRoom, Tool.FloorplanDimension, Tool.FloorplanGridAxis] as const`, and `FLOORPLAN_CREATIONS` mapping every floorplan tool to its `floorplan.*` IR type + default metric semantic payload (wall `thicknessMm: 200`, `heightMm: 2800`, `kind: "exterior"`; door `widthMm: 900`, `swing: "single-left"`, `hinge: "start-left"`; window `widthMm: 1200`, `sillHeightMm: 900`; etc.).
   - Wire `FLOORPLAN_TOOLS` into `TOOLS` and `creationFor`; keep the existing 2-argument signature `canUseTool(tool: ToolKind, readOnly: boolean): boolean` (`packages/core/src/tools.ts:510-517`) intact so every `FLOORPLAN_TOOLS` entry returns `true` when `readOnly === false` and `false` when `readOnly === true` (never change `canUseTool` to accept a `PageKind` string).
2. `packages/core/src/shape-catalogue.ts` (imitate `breadboard` / `pcb` entries at `:32-33`, `:182-198`):
   - Add `{ id: "floorplan", label: "Floor plan" }` to `SHAPE_CATEGORIES`.
   - Register all 6 single-point floorplan tools (`FloorplanDoor`, `FloorplanWindow`, `FloorplanStair`, `FloorplanColumn`, `FloorplanFixture`, `FloorplanAnnotation`) in `floorplan` category (multi-point tools `FloorplanWall`, `FloorplanRoom`, `FloorplanDimension`, `FloorplanGridAxis` are drawn point-by-point, mirroring `BreadboardWire` and `PcbTrack`).
3. `packages/core/src/shape-catalogue.test.ts`:
   - Add tests verifying `searchShapes({ query: "door" })` / `"floorplan"`, `findShape(Tool.FloorplanDoor)`, `canUseTool(tool, false) === true` / `canUseTool(tool, true) === false`, and `floorplan` vs `cad3d` page-kind isolation via `editor.canCreateOn` / `pageAcceptsElementType`.

## Pitfalls & What Not To Do

- Do not alter the `canUseTool(tool: ToolKind, readOnly: boolean)` signature (called across 8 UI/desktop call sites).
- `shape-catalogue.test.ts:18` asserts `editor.registry.get(shape.type)` is defined, which requires `fp-core-shapes-geo` to land first.
- Ensure `creationFor(tool)` returns valid integer-mm defaults passing `validateDocument` for every `Floorplan*` tool.
- Keep `FLOORPLAN_MULTI_POINT_TOOLS` aligned with `pointByPoint` in `packages/ui-solid/src/shape-search.test.ts` (owned by `fp-ui-workspace-palette`).

## Test Cases (`packages/core/src/shape-catalogue.test.ts`)

- All 6 single-point `Floorplan*` tools are found by `findShape(tool)` under category `"floorplan"` and resolve in `editor.registry.get(shape.type)`.
- `creationFor(tool)` returns a valid semantic spec for all 10 `FLOORPLAN_TOOLS`; `canUseTool(Tool.FloorplanWall, false) === true` and `canUseTool(Tool.FloorplanWall, true) === false`.
- `editor.canCreateOn(floorplanPage, "floorplan.wall")` -> `true`; `editor.canCreateOn(cadPage, "floorplan.wall")` -> `false`; `pageAcceptsElementType("floorplan", "cad.sketch")` -> `false`.

## Acceptance Criteria

- All 10 `Tool.Floorplan*` entries and `"floorplan"` catalogue entries work and pass focused tests.

## Verification

- `bun test packages/core/src/shape-catalogue.test.ts` (must exit 0).
- `bunx biome check packages/core/src/tools.ts packages/core/src/shape-catalogue.ts packages/core/src/shape-catalogue.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
