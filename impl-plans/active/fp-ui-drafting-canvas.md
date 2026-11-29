# Plan: fp-ui-drafting-canvas

- Wave 7; `dependsOn`: `["fp-ui-drafting", "fp-ui-canvas-view"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Section 6 (Canvas Rendering & Multi-Point Drafting)
- Writes: `impl-plans/active/fp-ui-drafting-canvas.md`, `packages/ui-solid/src/interaction/pointer.ts`, `packages/ui-solid/src/interaction/keyboard.ts`, `packages/ui-solid/src/interaction.ts`, `packages/ui-solid/src/FloorplanOverlay.tsx`, `packages/ui-solid/src/Canvas.tsx`, `packages/ui-solid/src/interaction-creation.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Wire pointer/keyboard gestures (`pointer.ts`, `keyboard.ts`, `interaction.ts`) to `createFloorplanTools`, add `FloorplanOverlay.tsx` rendering live `renderFloorplanJunctions` L/T caps plus multi-point drafting previews with `--nodetto-*` CSS tokens, and mount it in `Canvas.tsx` alongside `PcbOverlay` / `BreadboardOverlay`.

## Non-Goals

- Do not touch `interaction/floorplan.ts`, `context.ts`, `types.ts`, or `creation.ts` (owned by Wave 6 `fp-ui-drafting`) or `visual-units.tsx` / `ShapeView.tsx` (owned by `fp-ui-canvas-view`).
- Do not hardcode light/dark hex colors in `FloorplanOverlay.tsx`; use `--nodetto-*` tokens only.

## Target Files & Contracts

1. `packages/ui-solid/src/interaction/pointer.ts`, `packages/ui-solid/src/interaction/keyboard.ts`, `packages/ui-solid/src/interaction.ts`:
   - Assemble `createFloorplanTools(ctx)` in `interaction.ts` and expose `floorplanDraft` on the returned `Interaction` object (mirroring `createCircuitTools` / `pcbDraft`).
   - Route floorplan multi-point clicks, pointer-move cursor previews, double-click room close, right-click / tool-change / page-switch / read-only cancel in `pointer.ts`, and `Enter` / `Backspace` / `Escape` in `keyboard.ts`.
2. `packages/ui-solid/src/FloorplanOverlay.tsx` (imitate `packages/ui-solid/src/PcbOverlay.tsx:1-84`):
   - Render live page-level wall L/T junction caps via `buildFloorplanRenderIndex` + `renderFloorplanJunctions(index, FLOORPLAN_CANVAS_THEME)` (using `--nodetto-*` CSS tokens) so interior T-junctions and L-corners appear live on the canvas without bridging hosted opening voids.
   - Render the active `FloorplanDraft` rubber-band line or room polyline + closing segment preview using `var(--nodetto-accent)`.
3. `packages/ui-solid/src/Canvas.tsx` (`:544-565`, mirror `<Show when={isPcbPage()}><PcbOverlay ... /></Show>`):
   - Add `isFloorplanPage` memo and mount `<Show when={isFloorplanPage()}><FloorplanOverlay editor={props.editor} revision={signals.rev} draft={interaction.floorplanDraft} /></Show>`.
4. `packages/ui-solid/src/interaction-creation.test.ts`:
   - Add end-to-end interaction tests for 2-point wall drafting (including interior T-junction snap recording `endJunctionWallId`), multi-vertex room drafting (`Enter` / `Backspace` / close-on-first), `Escape` / tool-switch cancellation with 0 persisted elements, door wall-hosting, and pointer move through `Editor.moveElements`.

## Pitfalls & What Not To Do

- Never hardcode hex colors in `FloorplanOverlay.tsx`; import `FLOORPLAN_CANVAS_THEME` (`var(--nodetto-*)`) from `./shapes/FloorplanShapeView.tsx`.
- Cancel unfinished floorplan drafts whenever tool changes, page switches, or `readOnly()` becomes true.

## Test Cases (`packages/ui-solid/src/interaction-creation.test.ts`)

- Two clicks with `Tool.FloorplanWall` create 1 wall, return to `Tool.Select`, and undo in 1 step; snapping Click 2 to an existing wall interior persists `endJunctionWallId`.
- Multi-click + `Enter` with `Tool.FloorplanRoom` creates 1 closed room; `Backspace` pops last vertex; `Escape` or tool change mid-draft persists 0 elements and 0 undo steps.
- Placing `Tool.FloorplanDoor` near a wall auto-sets `hostWallId` and clamped `offsetMm`; pointer move updates semantic mm via `Editor.moveElements`.

## Acceptance Criteria

- Live wall junction caps and drafting previews mount on `Canvas.tsx` using `--nodetto-*` tokens, and end-to-end interaction creation/cancellation tests pass.

## Verification

- `bun test packages/ui-solid/src/interaction-creation.test.ts` (must exit 0).
- `bunx biome check packages/ui-solid/src/interaction/pointer.ts packages/ui-solid/src/interaction/keyboard.ts packages/ui-solid/src/interaction.ts packages/ui-solid/src/FloorplanOverlay.tsx packages/ui-solid/src/Canvas.tsx packages/ui-solid/src/interaction-creation.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
