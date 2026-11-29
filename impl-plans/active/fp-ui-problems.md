# Plan: fp-ui-problems

- Wave 7; `dependsOn`: `["fp-core-commands-barrel", "fp-ui-page-menu"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Section 6 (Problems Panel)
- Writes: `impl-plans/active/fp-ui-problems.md`, `packages/ui-solid/src/floorplan-problems.ts`, `packages/ui-solid/src/FloorplanProblemsPanel.tsx`, `packages/ui-solid/src/FloorplanProblemsPanel.css`, `packages/ui-solid/src/index.ts`, `packages/ui-solid/src/floorplan-problems.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Implement the floorplan architectural Problems panel (`FloorplanProblemsPanel`) mirroring `BpmnProblemsPanel` using existing CSS tokens only, and export `FloorplanProblemsPanel`, `FloorplanProblemsPanelProps`, and `newFloorplanPageOptions` from `packages/ui-solid/src/index.ts` for `apps/desktop`.

## Non-Goals

- Do not edit `apps/desktop/src/App.tsx` or `apps/desktop/src/page-workspace.ts` (owned by `fp-desktop-wiring`).
- Do not hardcode light/dark hex colors; use existing CSS custom properties from `apps/desktop/src/styles/base.css`.

## Target Files & Contracts

1. `packages/ui-solid/src/floorplan-problems.ts` (imitate `packages/ui-solid/src/bpmn-problems.ts` and `breadboard-problems.ts`):
   - Compute view rows from `lintFloorplanPage(document, pageId)` including `severity`, element label (fallback to element type/ID), `ruleId`, `message`, and `elementId`.
   - Export focus/select handler targeting the offending element on click or keyboard `Enter`/`Space`.
2. `packages/ui-solid/src/FloorplanProblemsPanel.tsx` & `FloorplanProblemsPanel.css` (imitate `BpmnProblemsPanel.tsx` / `BpmnProblemsPanel.css`):
   - Export `FloorplanProblemsPanel` and `type FloorplanProblemsPanelProps`.
   - Render only on `floorplan` pages; keyboard-reachable rows (`button` or `tabIndex={0}` + `Enter`/`Space` handling); styled strictly with existing CSS tokens for both light and dark themes.
3. `packages/ui-solid/src/index.ts` (imitate `BpmnProblemsPanel` export at `:126-128`):
   - Export `FloorplanProblemsPanel`, `type FloorplanProblemsPanelProps`, and `newFloorplanPageOptions`.
4. `packages/ui-solid/src/floorplan-problems.test.ts` (imitate `packages/ui-solid/src/bpmn-problems.test.ts`):
   - Test finding list mapping, deterministic ordering, clean page empty state, and focus/selection callback on activation.

## Pitfalls & What Not To Do

- Never hardcode hex colors in `FloorplanProblemsPanel.css`; reference existing CSS custom properties only.
- Keep `FloorplanProblemsPanel` hidden/empty on non-`floorplan` pages.

## Test Cases (`packages/ui-solid/src/floorplan-problems.test.ts`)

- Clean floorplan page -> empty problem rows.
- Floorplan with degenerate wall, self-crossing room, and narrow door -> rows list errors and warnings with element label, `ruleId`, and message.
- Activating a problem row selects and focuses the offending `elementId`.

## Acceptance Criteria

- `FloorplanProblemsPanel` is keyboard reachable, theme-token-styled, exported from `@nodetto/ui-solid`, and verified by focused tests.

## Verification

- `bun test packages/ui-solid/src/floorplan-problems.test.ts` (must exit 0).
- `bunx biome check packages/ui-solid/src/floorplan-problems.ts packages/ui-solid/src/FloorplanProblemsPanel.tsx packages/ui-solid/src/FloorplanProblemsPanel.css packages/ui-solid/src/index.ts packages/ui-solid/src/floorplan-problems.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
