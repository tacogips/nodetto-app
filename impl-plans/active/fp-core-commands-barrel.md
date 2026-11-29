# Plan: fp-core-commands-barrel

- Wave 5; `dependsOn`: `["fp-core-lint", "fp-core-tools-catalogue", "fp-core-svg-export"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 4.2, 4.6, 9 (`fp-core-shapes-commands`)
- Writes: `impl-plans/active/fp-core-commands-barrel.md`, `packages/core/src/commands.ts`, `packages/core/src/editor/facade/page-editing.ts`, `packages/core/src/editor/transform.ts`, `packages/core/src/shape-warnings.ts`, `packages/core/src/index.ts`, `packages/core/src/floorplan/editor.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Wire `Page.floorplanScale` commands/undo, shared scale-aware semantic movement (`movableOrigins` / `planElementMoves` with hosted-opening slide, move-with-host, and `O(W)` wall trunk-reference lifecycle), authoring warnings (`shape-warnings.ts`), and all `@nodetto/core` floorplan barrel exports in `packages/core/src/index.ts`, unlocking all UI and CLI plans in Wave 6.

## Non-Goals

- Do not alter existing visual move, PCB semantic move, or non-floorplan command behavior.
- Do not edit UI or CLI files (owned by Wave 6 plans).

## Target Files & Contracts

1. `packages/core/src/commands.ts` & `packages/core/src/editor/facade/page-editing.ts`:
   - Validate and apply optional `floorplanScale` in `updatePage` (with undo restoring prior `floorplanScale` / `undefined`) and add `editor.setPageFloorplanScale(id: PageId, scale: FloorplanScale | undefined): void`.
2. `packages/core/src/editor/transform.ts` (imitate `isPcbElementType` in `movableOrigins:99` and `planElementMoves:38`):
   - `movableOrigins(store, ids)`: for `isFloorplanElementType`, use `floorplanAnchorMm` + owning page's `resolveFloorplanScale` ratio via `pointMmToCanvas` even when `visual.x`/`visual.y` are absent.
   - `planElementMoves(store, moves)`:
     - Hosted `floorplan.door`/`window` whose `hostWallId` is in `movingIds`: emit NO command (moves once with host wall).
     - Hosted `floorplan.door`/`window` moved alone: project target mm onto host wall (`projectPointOntoWallMm`), clamp `offsetMm` to `[0, Math.max(0, wallLengthMm - widthMm)]`, emit one `updateSemantic`.
     - Unhosted `floorplan.door`/`window`: fall through to standard `updateVisual`.
     - Other `floorplan.*`: compute integer `(dxMm, dyMm)` at owning page scale, translate via `translateFloorplanSemantic`, emit one `updateSemantic`.
     - For moved `floorplan.wall`: preserve `startJunctionWallId`/`endJunctionWallId` when referenced trunk also moved by same delta or still passes `isInteriorJunctionContact`, else clear stale ref in `O(1)`. If any `floorplan.wall` moved, run ONE `O(W)` pass over unmoved same-page walls to clear stale `startJunctionWallId`/`endJunctionWallId` whose moved trunk no longer passes `isInteriorJunctionContact` (all inside `Editor.moveElements`'s single undoable batch).
3. `packages/core/src/shape-warnings.ts` (lines 98-135):
   - Add `hostWallId: "Host wall"`, `startJunctionWallId: "Start junction wall"`, `endJunctionWallId: "End junction wall"` to `names` and `local`, warning on missing, non-`floorplan.wall`, or cross-page targets.
4. `packages/core/src/index.ts`:
   - Re-export all public floorplan symbols (`scale`, `walls`, `openings`, `room`, `lint`, `geometry`, `render`, `FLOORPLAN_TOOLS`, `FLOORPLAN_MULTI_POINT_TOOLS`, `FLOORPLAN_CREATIONS`, `FloorplanToolKind`).
5. `packages/core/src/floorplan/editor.test.ts`:
   - Tests for `setPageFloorplanScale` + undo, `movableOrigins` + `planElementMoves` at `1:100`, hosted-opening slide & move-with-host, joint wall+trunk move preserving ref, solo branch/trunk move clearing stale ref + undo restoring it, trunk deletion detaching branch ref via `onReferenceDeleted: "detach"`, and `shapeAuthoringWarnings`.

## Pitfalls & What Not To Do

- Never emit both `updateSemantic` and `updateVisual` for a semantic-only floorplan element move; omit no-op moves (`dxMm === 0 && dyMm === 0`).
- Keep stale trunk-reference cleanup strictly `O(W)` per `planElementMoves` call (one pass over page walls, never `O(M * W)`).
- Type all indexed reads for `noUncheckedIndexedAccess`.

## Test Cases (`packages/core/src/floorplan/editor.test.ts`)

- Wall `(0,0)->(4000,0)` on `1:100` page with empty `visual: {}`: `movableOrigins` returns `[{ id, x: 0, y: 0 }]`; `moveElements([{ id, x: 80, y: 40 }])` moves endpoints to `(2000,1000)->(6000,1000)`; `undo()` restores `(0,0)->(4000,0)`.
- Hosted door moved with wall stays at same `offsetMm`; moved alone slides & clamps along wall.
- Moving branch+trunk together keeps `endJunctionWallId`; moving trunk away clears `endJunctionWallId` in same undo batch and `undo()` restores it; deleting trunk detaches `endJunctionWallId` without deleting branch.
- `setPageFloorplanScale(page, { ratio: 100, unit: "cm", gridMm: 25 })` updates page and `undo()` restores prior state.

## Acceptance Criteria

- Shared semantic moves, scale commands, reference detach/cleanup, warnings, and `@nodetto/core` barrel exports all pass focused tests.

## Verification

- `bun test packages/core/src/floorplan/editor.test.ts packages/core/src/editor.test.ts packages/core/src/shape-warnings.test.ts` (must exit 0).
- `bunx biome check packages/core/src/commands.ts packages/core/src/editor/facade/page-editing.ts packages/core/src/editor/transform.ts packages/core/src/shape-warnings.ts packages/core/src/index.ts packages/core/src/floorplan/editor.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
