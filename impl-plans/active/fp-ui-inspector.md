# Plan: fp-ui-inspector

- Wave 6; `dependsOn`: `["fp-core-commands-barrel"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 4.4, 6 (Inspector)
- Writes: `impl-plans/active/fp-ui-inspector.md`, `packages/ui-solid/src/inspector/floorplan-edits.ts`, `packages/ui-solid/src/inspector/FloorplanSection.tsx`, `packages/ui-solid/src/inspector/PageSection.tsx`, `packages/ui-solid/src/Inspector.tsx`, `packages/ui-solid/src/inspector/floorplan-edits.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Add floorplan page-scale controls in `PageSection.tsx` and the element inspector section `FloorplanSection.tsx` mounted in `Inspector.tsx` (opening `"specific"` tab `"Floor plan"` first for `floorplan.*`, displaying live `m²` area & perimeter or `"Invalid boundary"` for invalid rooms).

## Non-Goals

- Do not touch `FloorplanProblemsPanel` (`fp-ui-problems`) or `apps/desktop/src/App.tsx` (`fp-desktop-wiring`).
- Do not hardcode theme colors; use existing inspector controls and CSS tokens only.

## Target Files & Contracts

1. `packages/ui-solid/src/inspector/floorplan-edits.ts` (imitate `packages/ui-solid/src/inspector/pcb-edits.ts` and `breadboard-edits.ts`):
   - Pure edit helpers updating integer-mm semantic fields via `editor.apply([{ type: "updateSemantic", ... }])` and page scale via `editor.setPageFloorplanScale(pageId, scale)` (clamping to IR bounds).
   - Helper computing room display summary from `roomValidity(room)` (`formatAreaMm2` + `formatLengthMm(roomPerimeterMm(...))` when valid, or `"Invalid boundary"` when `!valid`).
2. `packages/ui-solid/src/inspector/PageSection.tsx`:
   - When `page.kind === "floorplan"`, render scale ratio presets (`1:20`..`1:500` + custom integer), display unit (`mm`/`cm`/`m`), and snap grid mm controls, disabled in read-only mode.
3. `packages/ui-solid/src/inspector/FloorplanSection.tsx` & `packages/ui-solid/src/Inspector.tsx` (imitate `PcbSection.tsx` and `Inspector.tsx:369-376`):
   - Mount `<FloorplanSection editor={props.editor} element={element()} />` in `Inspector.tsx` and open `"specific"` tab first with label `"Floor plan"` for `isFloorplanElementType`.
   - Expose all Design Section 6 controls: wall thickness/height/kind + computed length; door width/swing/hinge/offset/hostWallId; window width/height/sillHeight/kind/offset/hostWallId; room name/finish/closed + live area/perimeter or `"Invalid boundary"`; stair, column, fixture, dimension, grid axis, annotation fields.
4. `packages/ui-solid/src/inspector/floorplan-edits.test.ts`:
   - Unit tests for scale edits, wall/door/window/room edits, undoability, and valid vs self-crossing room area readout (`"Invalid boundary"`).

## Pitfalls & What Not To Do

- Never display `roomAreaMm2` when `!roomValidity(room).valid`; show `"Invalid boundary"` instead while keeping all fields editable.
- Keep all controls keyboard reachable and disabled when `readOnly` is active.

## Test Cases (`floorplan-edits.test.ts`)

- Scale edit sets `floorplanScale` to `{ ratio: 100, unit: "m", gridMm: 100 }` and undo restores prior scale.
- Wall thickness edit updates `thicknessMm` as integer within `[10, 5000]`; door swing/width edit persists cleanly.
- Valid `4000x3000` room readout returns `"12.00 m²"`; self-crossing bowtie room readout returns `"Invalid boundary"`.

## Acceptance Criteria

- Floorplan page-scale and element inspector controls are mounted, keyboard reachable, theme-token-styled, and verified by focused tests.

## Verification

- `bun test packages/ui-solid/src/inspector/floorplan-edits.test.ts` (must exit 0).
- `bunx biome check packages/ui-solid/src/inspector/floorplan-edits.ts packages/ui-solid/src/inspector/FloorplanSection.tsx packages/ui-solid/src/inspector/PageSection.tsx packages/ui-solid/src/Inspector.tsx packages/ui-solid/src/inspector/floorplan-edits.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
