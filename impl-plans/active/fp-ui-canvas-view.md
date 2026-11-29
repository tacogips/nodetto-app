# Plan: fp-ui-canvas-view

- Wave 6; `dependsOn`: `["fp-core-commands-barrel"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 4.2, 4.4, 4.6, 6 (Canvas Rendering)
- Writes: `impl-plans/active/fp-ui-canvas-view.md`, `packages/ui-solid/src/shapes/FloorplanShapeView.tsx`, `packages/ui-solid/src/shapes/ShapeView.tsx`, `packages/ui-solid/src/canvas/visual-units.tsx`, `packages/ui-solid/src/shapes/floorplan-view.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Render all 10 `floorplan.*` element types on the SolidJS canvas via `FloorplanShapeView.tsx` mounted in `ShapeView.tsx`, propagate a page-revision-memoized `FloorplanRenderIndex` and `resolveElement` from `packages/ui-solid/src/canvas/visual-units.tsx`, and style using exact `--nodetto-*` CSS tokens from `apps/desktop/src/styles/base.css`.

## Non-Goals

- Do not touch `Canvas.tsx`, `FloorplanOverlay.tsx`, or `interaction/*` (owned by `fp-ui-drafting` and `fp-ui-drafting-canvas`).
- Do not hardcode light/dark hex colors; use `var(--nodetto-ink)`, `var(--nodetto-muted)`, `var(--nodetto-line)`, `var(--nodetto-surface)`, `var(--nodetto-accent)`, `var(--nodetto-accent-soft)` only.

## Target Files & Contracts

1. `packages/ui-solid/src/shapes/FloorplanShapeView.tsx` (imitate `packages/ui-solid/src/shapes/PcbShapeView.tsx` and `BreadboardShapeView.tsx`):
   - Export `FLOORPLAN_CANVAS_THEME: SvgTheme` using exact `base.css` tokens (`ink: "var(--nodetto-ink)"`, `muted: "var(--nodetto-muted)"`, `line: "var(--nodetto-line)"`, `surface: "var(--nodetto-surface)"`, `accent: "var(--nodetto-accent)"`, `accentSoft: "var(--nodetto-accent-soft)"`).
   - Consume shared `@nodetto/core` helpers (`renderFloorplanShape`, `buildFloorplanRenderIndex`, `resolveFloorplanScale`, `roomValidity`) using the passed `floorplanIndex` and `resolveElement` (with a safe standalone fallback when `ShapeView` renders outside `Canvas`, e.g. palette previews).
   - Suppress usable-area labels for invalid/self-crossing rooms (`!roomValidity(room).valid`) while rendering their outline and name.
2. `packages/ui-solid/src/shapes/ShapeView.tsx` (`ShapeViewProps:48-66`):
   - Add optional `readonly floorplanIndex?: Accessor<FloorplanRenderIndex | undefined>` and `readonly resolveElement?: (id: ElementId) => Element | undefined` to `ShapeViewProps` and route `isFloorplanElementType(props.element.type)` to `<FloorplanShapeView ... />`.
3. `packages/ui-solid/src/canvas/visual-units.tsx` (`createVisualUnitRenderer:240-295`, mirror `pcbHidden` at `:284`):
   - Memoize `buildFloorplanRenderIndex(pageElements, ratio)` ONCE per page revision when the current page is `kind === "floorplan"`, and pass `floorplanIndex` plus `resolveElement={(id) => props.editor.store.get(id)}` into `<ShapeView ... />` so walls cut cleanly around hosted openings, doors/windows resolve `hostWallId`, and custom `1:100` scales render accurately.
4. `packages/ui-solid/src/shapes/floorplan-view.test.ts` (imitate `packages/ui-solid/src/shapes/pcb-view.test.ts`):
   - Test rendering for all 10 `floorplan.*` types at `1:50` and `1:100`, hosted opening cuts on walls, valid vs self-crossing room area label behavior, standalone fallback, and `--nodetto-*` CSS token usage.

## Pitfalls & What Not To Do

- Never use `var(--ink)` / `var(--line)` without the `--nodetto-` prefix; `base.css` defines `--nodetto-*`.
- Never call `buildFloorplanRenderIndex` inside individual `FloorplanShapeView` renders on a live page; memoize once per page revision in `visual-units.tsx`.
- Live page-level `renderFloorplanJunctions` caps mount in `FloorplanOverlay.tsx` via `fp-ui-drafting-canvas`.

## Test Cases (`packages/ui-solid/src/shapes/floorplan-view.test.ts`)

- Wall with hosted door renders cut solid segments + door swing arc; `1:100` page halves canvas width vs `1:50`.
- Valid room renders formatted `m²` area label; self-crossing room renders outline/name with no area figure.
- Rendered markup uses `var(--nodetto-ink)` / `var(--nodetto-line)` etc. with zero hardcoded theme hex colors.

## Acceptance Criteria

- All 10 `floorplan.*` elements render on canvas with memoized `FloorplanRenderIndex`, `resolveElement`, and `--nodetto-*` CSS tokens and pass focused view tests.

## Verification

- `bun test packages/ui-solid/src/shapes/floorplan-view.test.ts` (must exit 0).
- `bunx biome check packages/ui-solid/src/shapes/FloorplanShapeView.tsx packages/ui-solid/src/shapes/ShapeView.tsx packages/ui-solid/src/canvas/visual-units.tsx packages/ui-solid/src/shapes/floorplan-view.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
