# Plan: fp-ui-workspace-palette

- Wave 6; `dependsOn`: `["fp-core-commands-barrel"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Section 6 (Workspace & Shape Palette)
- Writes: `impl-plans/active/fp-ui-workspace-palette.md`, `packages/ui-solid/src/tools.ts`, `packages/ui-solid/src/workspaces.ts`, `packages/ui-solid/src/shape-palette.ts`, `packages/ui-solid/src/ShapePalette.tsx`, `packages/ui-solid/src/shape-search.ts`, `packages/ui-solid/src/workspaces.test.ts`, `packages/ui-solid/src/shape-search.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Add the dedicated `"floorplan"` workspace, first-principles architectural palette icons, `FLOORPLAN_SHAPES` palette group, and shape-search integration in `@nodetto/ui-solid`.

## Non-Goals

- Do not touch `PageTabs.tsx`, `PageList.tsx`, `page-kind-ui.ts` (`fp-ui-page-menu`), `Canvas.tsx` (`fp-ui-drafting`), or `apps/desktop/src/page-workspace.ts` (`fp-desktop-wiring`).
- Do not copy third-party icons or hardcode light/dark colors; use `currentColor` and existing CSS tokens.

## Target Files & Contracts

1. `packages/ui-solid/src/tools.ts`:
   - Re-export `FLOORPLAN_TOOLS`, `FLOORPLAN_MULTI_POINT_TOOLS`, `FLOORPLAN_CREATIONS`, and `type FloorplanToolKind` from `@nodetto/core`.
2. `packages/ui-solid/src/workspaces.ts` (imitate `"pcb"` / `"breadboard"` / `"bpmn"` entries in `WORKSPACES:105-146`):
   - Add `{ id: "floorplan", label: "Floor plan", design: false, shapes: false, tools: [...] }` containing creation tools only: all 10 `FLOORPLAN_TOOLS` plus optional `Tool.Text` (NEVER `Tool.Hand` or nonexistent `Tool.TextNote`, so `workspaces.test.ts:78-85`'s `canUseTool(tool, true) === (tool === Tool.Select)` and `creationFor(tool) !== null` invariants pass).
3. `packages/ui-solid/src/shape-palette.ts` & `packages/ui-solid/src/ShapePalette.tsx` (imitate `BPMN_SHAPES:266`, `PCB_SHAPES:333`, `PRIMARY_TOOLS:485`, `workspaceShapes:500`, `shapePaletteGroups:537`):
   - Add first-principles architectural SVG paths to `PALETTE_ICONS` for wall, door, window, room, stair, column, fixture, dimension, grid axis, and annotation.
   - Export `FLOORPLAN_SHAPES: readonly ShapePaletteItem[]` (all 10 floorplan tools); spread `...FLOORPLAN_SHAPES` into `PALETTE_SHAPES`; add `floorplan` entry to `PRIMARY_TOOLS` (`satisfies Record<WorkspaceId, readonly ToolKind[]>`, floorplan creation tools only — never `Tool.Select` or `Tool.Hand`); wire `id === "floorplan"` in `additionalShapes` (`[...FLOORPLAN_SHAPES, ...COMMON_SHAPES]`), `workspaceShapes`, `shapePaletteGroups`'s `category()` helper (returning `"Floor plan"` for `FLOORPLAN_SHAPES`), and `ShapePalette.tsx`.
4. `packages/ui-solid/src/shape-search.ts`:
   - Include `...FLOORPLAN_SHAPES` in `paletteItems()`.
5. `packages/ui-solid/src/workspaces.test.ts` & `packages/ui-solid/src/shape-search.test.ts`:
   - Add `"floorplan"` workspace assertions; include `FLOORPLAN_SHAPES` and add the 4 multi-point tools (`Tool.FloorplanWall`, `Tool.FloorplanRoom`, `Tool.FloorplanDimension`, `Tool.FloorplanGridAxis`) to `pointByPoint` in `shape-search.test.ts:18` so every single-point floorplan palette item is verified against `findShape`.

## Pitfalls & What Not To Do

- Do not omit `FLOORPLAN_MULTI_POINT_TOOLS` from `pointByPoint` in `shape-search.test.ts`, or the palette-to-catalogue test will fail.
- Keep `workspaces.test.ts` expectations for existing workspaces unchanged.

## Test Cases (`workspaces.test.ts`, `shape-search.test.ts`)

- `WORKSPACES` includes `"floorplan"` with all 10 `FLOORPLAN_TOOLS`.
- `workspaceShapes("floorplan")` returns `FLOORPLAN_SHAPES`; `searchPaletteShapes("door")` and `searchPaletteShapes("floorplan")` find `Tool.FloorplanDoor` and floorplan tools.
- Every non-multi-point item in `FLOORPLAN_SHAPES` resolves in `findShape`.

## Acceptance Criteria

- Floorplan workspace, first-principles palette icons, and palette search work cleanly and pass all workspace and search tests.

## Verification

- `bun test packages/ui-solid/src/workspaces.test.ts packages/ui-solid/src/shape-search.test.ts` (must exit 0).
- `bunx biome check packages/ui-solid/src/tools.ts packages/ui-solid/src/workspaces.ts packages/ui-solid/src/shape-palette.ts packages/ui-solid/src/ShapePalette.tsx packages/ui-solid/src/shape-search.ts packages/ui-solid/src/workspaces.test.ts packages/ui-solid/src/shape-search.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
