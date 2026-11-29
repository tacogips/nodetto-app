# Plan: fp-desktop-wiring

- Wave 8; `dependsOn`: `["fp-ui-workspace-palette", "fp-ui-problems", "fp-ui-canvas-view", "fp-ui-drafting-canvas", "fp-ui-inspector"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Section 6 (Workspace & Problems Panel Integration)
- Writes: `impl-plans/active/fp-desktop-wiring.md`, `apps/desktop/src/page-workspace.ts`, `apps/desktop/src/App.tsx`, `apps/desktop/src/page-workspace.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Wire the `"floorplan"` dedicated workspace and page naming in `apps/desktop/src/page-workspace.ts` and mount `<FloorplanProblemsPanel />` in `apps/desktop/src/App.tsx` alongside `BpmnProblemsPanel` and `BreadboardProblemsPanel`.

## Non-Goals

- Do not touch `packages/ui-solid/*` (already completed in Waves 6-7) or add new desktop styles/dependencies.
- Do not modify `apps/desktop/src-tauri/*`.

## Target Files & Contracts

1. `apps/desktop/src/page-workspace.ts` (`DEDICATED_WORKSPACES:4`, `DEDICATED_PAGE_NAMES:13`):
   - Add `floorplan: "floorplan"` to `DEDICATED_WORKSPACES`.
   - Add `floorplan: "Floor plan"` to `DEDICATED_PAGE_NAMES`.
2. `apps/desktop/src/App.tsx` (imitate `BpmnProblemsPanel` / `BreadboardProblemsPanel` imports at `:46-49` and mount at `:1183-1196`):
   - Import `FloorplanProblemsPanel` from `@nodetto/ui-solid` and mount it in the problems pane with the same editor/selection/focus wiring as `BpmnProblemsPanel`.
3. `apps/desktop/src/page-workspace.test.ts`:
   - Add test assertions verifying `floorplan` resolves to dedicated workspace `"floorplan"` and page label `"Floor plan"`, while `"architecture"` remains mapped unchanged.

## Pitfalls & What Not To Do

- Do not alter `"architecture"` or `"cad3d"` workspace mappings in `page-workspace.ts`.
- Keep existing `App.tsx` panel layout and keyboard focus behavior intact.

## Test Cases (`apps/desktop/src/page-workspace.test.ts`)

- Page `{ kind: "floorplan" }` selects workspace `"floorplan"` and dedicated page name `"Floor plan"`.
- Page `{ kind: "architecture" }` retains its existing workspace mapping unchanged.

## Acceptance Criteria

- Desktop workspace routing and `FloorplanProblemsPanel` mounting are wired and `page-workspace.test.ts` passes cleanly.

## Verification

- `bun test apps/desktop/src/page-workspace.test.ts` (must exit 0).
- `bunx biome check apps/desktop/src/page-workspace.ts apps/desktop/src/App.tsx apps/desktop/src/page-workspace.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
