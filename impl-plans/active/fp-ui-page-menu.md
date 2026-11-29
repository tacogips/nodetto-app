# Plan: fp-ui-page-menu

- Wave 6; `dependsOn`: `["fp-core-commands-barrel"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Section 6 (Workspace & First-Floorplan Page Creation Menu)
- Writes: `impl-plans/active/fp-ui-page-menu.md`, `packages/ui-solid/src/page-kind-ui.ts`, `packages/ui-solid/src/PageTabs.tsx`, `packages/ui-solid/src/PageList.tsx`, `packages/ui-solid/src/PageList.css`, `packages/ui-solid/src/page-kind-ui.test.ts`, `packages/ui-solid/src/PageList.test.tsx`, `packages/ui-solid/src/test-dom/page-list.dom.tsx`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Enable creating the first `floorplan` page directly from a freeform-only document via a keyboard-reachable, read-only-gated Add-page kind menu beside `+` in `PageTabs.tsx` and `PageList.tsx`, while preserving `newPageOptionsFor` current-page defaults.

## Non-Goals

- Do not touch `packages/ui-solid/src/index.ts` (owned by `fp-ui-problems`) or `apps/desktop/src/page-workspace.ts` (owned by `fp-desktop-wiring`).
- Do not hardcode theme colors; use existing CSS custom properties only.

## Target Files & Contracts

1. `packages/ui-solid/src/page-kind-ui.ts` (imitate existing `cad3d` handling in `newPageOptionsFor:10`):
   - Keep `newPageOptionsFor(currentPage, pages, ...)` preserving current-page defaults: on an existing `floorplan` page, return `{ kind: "floorplan", name: "Floor plan N" }` (incrementing `N` cleanly); on `freeform`, continue returning `{}`.
   - Export `newFloorplanPageOptions(pages: readonly Page[]): { readonly kind: "floorplan"; readonly name: string }`.
2. `packages/ui-solid/src/PageTabs.tsx`, `packages/ui-solid/src/PageList.tsx`, `packages/ui-solid/src/PageList.css`:
   - Add a keyboard-reachable Add-page kind menu button beside `+` (read-only gated via `disabled={readOnly()}`, `aria-haspopup="menu"`, `aria-expanded`, arrow-key / `Enter` / `Escape` navigation using existing `menu-navigation.ts`, styled with existing CSS tokens).
   - Menu items: **"Blank page"** (existing default creation) and **"Floor plan"** (`props.editor.createPage(newFloorplanPageOptions(pages))`).
3. `packages/ui-solid/src/page-kind-ui.test.ts`, `packages/ui-solid/src/test-dom/page-list.dom.tsx`, & `packages/ui-solid/src/PageList.test.tsx`:
   - Test `newFloorplanPageOptions` and `newPageOptionsFor` in `page-kind-ui.test.ts`.
   - Add the Add-page kind menu DOM test case (e.g., logging `ok floorplan-menu` after opening the menu, activating `"Floor plan"`, and checking read-only gating) in `packages/ui-solid/src/test-dom/page-list.dom.tsx` and assert it in the wrapper `packages/ui-solid/src/PageList.test.tsx`.

## Pitfalls & What Not To Do

- Do not change what clicking `+` directly does on a `freeform` or `cad3d` page (existing tests in `page-kind-ui.test.ts` pin those exact outputs).
- Ensure the menu closes on `Escape`, outside click, and item activation, and is disabled when `readOnly()` is true.

## Test Cases (`page-kind-ui.test.ts`, `test-dom/page-list.dom.tsx`, `PageList.test.tsx`)

- `newFloorplanPageOptions([freeform])` -> `{ kind: "floorplan", name: "Floor plan 1" }`; with one existing floorplan -> `"Floor plan 2"`.
- `newPageOptionsFor(floorplanPage, [freeform, floorplanPage], true)` -> `{ kind: "floorplan", name: "Floor plan 2" }`; `newPageOptionsFor(freeform, [freeform], true)` -> `{}`.
- Opening the Add-page menu in `test-dom/page-list.dom.tsx` and choosing `"Floor plan"` creates a `kind: "floorplan"` page; when read-only, the menu trigger is disabled.

## Acceptance Criteria

- Users can create their first `floorplan` page via keyboard or pointer from a freeform-only document; existing Add-page defaults remain unchanged.

## Verification

- `bun test packages/ui-solid/src/page-kind-ui.test.ts packages/ui-solid/src/PageList.test.tsx` (must exit 0).
- `bunx biome check packages/ui-solid/src/page-kind-ui.ts packages/ui-solid/src/PageTabs.tsx packages/ui-solid/src/PageList.tsx packages/ui-solid/src/PageList.css packages/ui-solid/src/page-kind-ui.test.ts packages/ui-solid/src/PageList.test.tsx packages/ui-solid/src/test-dom/page-list.dom.tsx` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
