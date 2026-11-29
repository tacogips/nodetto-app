# Plan: fp-ui-drafting

- Wave 6; `dependsOn`: `["fp-core-commands-barrel"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 4.2, 6 (Multi-Point Drafting)
- Writes: `impl-plans/active/fp-ui-drafting.md`, `packages/ui-solid/src/interaction/floorplan.ts`, `packages/ui-solid/src/interaction/floorplan.test.ts`, `packages/ui-solid/src/interaction/context.ts`, `packages/ui-solid/src/interaction/types.ts`, `packages/ui-solid/src/interaction/creation.ts`, `packages/core/src/cad/emitters.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Implement the floorplan multi-point drafting state machine (`interaction/floorplan.ts`), add `floorplanDraft` state to `interaction/context.ts` and `interaction/types.ts`, and wire single-point & multi-point floorplan commits (including snapped `startJunctionWallId`/`endJunctionWallId` and hosted door/window auto-attachment) in `interaction/creation.ts`.

## Non-Goals

- Do not touch `pointer.ts`, `keyboard.ts`, `interaction.ts`, `Canvas.tsx`, `FloorplanOverlay.tsx`, or `interaction-creation.test.ts` (owned by Wave 7 `fp-ui-drafting-canvas`).
- Do not add a second movement hook outside `Editor.moveElements` / `movableOrigins` / `planElementMoves`.

## Target Files & Contracts

1. `packages/ui-solid/src/interaction/floorplan.ts` (imitate `packages/ui-solid/src/interaction/circuit.ts` & `packages/ui-solid/src/pcb-interaction.ts`):
   - Export `FloorplanDraft` (2-point line draft for `Tool.FloorplanWall`/`FloorplanDimension`/`FloorplanGridAxis` storing `tool`, `startMm`, `startJunctionWallId?`, `cursorMm`; polygon draft for `Tool.FloorplanRoom` storing `vertices: readonly FloorplanPointMm[]`, `cursorMm`) and `createFloorplanTools(ctx)`.
   - `Tool.FloorplanWall`: Click 1 snaps `startMm` via `snapPointMm` (`O(W)`), recording `startJunctionWallId` when `snapKind === "interior"`; Click 2 snaps `endMm` (Shift constrains to 0/45/90 deg, retaining `endJunctionWallId` only if `isInteriorJunctionContact(endMm, trunk)` still succeeds), commits via `creation.ts` when `endMm != startMm`.
   - `Tool.FloorplanRoom`: Click 1..k appends snapped vertices; closing onto `vertices[0]`, double-clicking, or `finishFloorplanDraft()` with `>= 3` vertices commits `closed: true`; `popFloorplanVertex()` (`Backspace`) pops last vertex; `cancelFloorplanDraft()` clears draft with 0 persisted elements and 0 history entries.
2. `packages/ui-solid/src/interaction/context.ts` & `packages/ui-solid/src/interaction/types.ts`:
   - Add `floorplanDraft` reactive state (`FloorplanDraft | null`) to `InteractionContext` and `Interaction` (mirroring `pcbDraft`).
3. `packages/ui-solid/src/interaction/creation.ts` & `packages/core/src/cad/emitters.test.ts`:
   - Keep `editor.createElement` calls inside `creation.ts` (already classified `"C"` in `emitters.test.ts`, or classify any new emitter if needed); single-point `Tool.FloorplanDoor` / `Tool.FloorplanWindow` placed within `snapRadiusMm` of an existing wall auto-sets `hostWallId` and clamped `offsetMm`.
4. `packages/ui-solid/src/interaction/floorplan.test.ts`:
   - Unit tests for the draft state machine: 2-point wall snap + `endJunctionWallId` capture + Shift constraint, room multi-vertex collection + `Backspace` + close-on-first + `Enter`, cancellation with 0 elements/undo steps, and door auto-hosting.

## Pitfalls & What Not To Do

- Import `Tool` / `FLOORPLAN_TOOLS` directly from `@nodetto/core` so this plan stays independent of `fp-ui-workspace-palette`.
- Never open `beginBatch` during an unfinished draft; commit via ONE undoable `createElement` call.

## Test Cases (`packages/ui-solid/src/interaction/floorplan.test.ts`, `emitters.test.ts`)

- Two wall clicks with Click 2 snapped onto an existing wall interior produce one commit carrying `endJunctionWallId`; Shift-constrained move off the trunk clears `endJunctionWallId`.
- Three+ room vertices + close/finish produce a closed `floorplan.room`; `Backspace` pops last vertex; cancel leaves draft `null` with 0 elements created.
- Door placement within `snapRadiusMm` of a wall sets `hostWallId` and clamped `offsetMm`; `emitters.test.ts` passes.

## Acceptance Criteria

- Floorplan drafting state machine, context/types, creation commits, and emitter classification pass focused unit tests.

## Verification

- `bun test packages/ui-solid/src/interaction/floorplan.test.ts packages/core/src/cad/emitters.test.ts` (must exit 0).
- `bunx biome check packages/ui-solid/src/interaction/floorplan.ts packages/ui-solid/src/interaction/floorplan.test.ts packages/ui-solid/src/interaction/context.ts packages/ui-solid/src/interaction/types.ts packages/ui-solid/src/interaction/creation.ts packages/core/src/cad/emitters.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
