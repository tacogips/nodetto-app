# freehand-08-ui-workspaces — Freehand Workspace, Universal Non-CAD Palette/Search, and Desktop Page Switching

- Wave: 4 | `dependsOn`: `freehand-04b-core-sketch` | Design: `design-docs/specs/design-freehand.md` (Sections 6.1, 6.2)
- Owned source/tests: `packages/ui-solid/src/workspaces.ts`, `packages/ui-solid/src/shape-palette.ts`, `packages/ui-solid/src/shape-search.ts`, `packages/ui-solid/src/ShapePalette.tsx`, `packages/ui-solid/src/page-kind-ui.ts`, `apps/desktop/src/shell/workspace.ts`, `packages/ui-solid/src/workspaces.test.ts`, `packages/ui-solid/src/cad-palette.test.ts`, `packages/ui-solid/src/freehand-palette.test.ts` (new), `apps/desktop/src/page-workspace.test.ts`
- Plan file: `impl-plans/active/freehand-08-ui-workspaces.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Add the `"freehand"` workspace and page-switching behavior (usable on any non-`cad3d` page), expose `FREEHAND_SHAPES` (`Pen`, `Marker`, `Highlighter`, `Eraser`, `Freehand write`) in `ShapePalette` and `searchPaletteShapes` across all 15 non-`cad3d` workspaces while keeping `cad3d` strictly excluded, and support click-to-place & drag-to-place for `Tool.FreehandBox`.
Non-goals: do not edit `Toolbar.tsx`, `Canvas.tsx`, `FreehandInput.tsx`, or `Inspector.tsx` (owned by Waves 6-7); do not change `WORKSPACES[0] === "flow"` or `"usecase"` immediately after `"component"`.

## Changes

1. `packages/ui-solid/src/workspaces.ts` (imitate existing `WORKSPACES` entries):
   - Insert `"freehand"` immediately after `"flow"` (keeping `"flow"` at index 0 and `"usecase"` immediately after `"component"`): `{ id: "freehand", label: "Freehand", design: false, shapes: true, tools: [Pen, Marker, Highlighter, Eraser, Freehand write] }`.
2. `packages/ui-solid/src/shape-palette.ts`, `shape-search.ts`, `ShapePalette.tsx` (imitate `PALETTE_ICONS`, `PRIMARY_TOOLS`, `shapePaletteGroups`):
   - Add crisp original 32x32 SVG paths to `PALETTE_ICONS` for `marker`, `highlighter`, `eraser`, and `sketchBox` (reusing `draw` for Pen).
   - Export `FREEHAND_SHAPES` with `[Tool.Freehand ("Pen"), Tool.FreehandMarker ("Marker"), Tool.FreehandHighlighter ("Highlighter"), Tool.FreehandEraser ("Eraser"), Tool.FreehandBox ("Freehand write")]`, and spread `...FREEHAND_SHAPES` into `PALETTE_SHAPES` (`packages/ui-solid/src/shape-palette.ts:487-508`) so `workspaceShapes("freehand")` resolves all 5 tools without throwing (`FH-P04`).
   - Add `PRIMARY_TOOLS.freehand = [Tool.Freehand, Tool.FreehandMarker, Tool.FreehandHighlighter, Tool.FreehandEraser, Tool.FreehandBox, Tool.Text, Tool.Note, Tool.Rectangle, Tool.Ellipse, Tool.Connector, Tool.Frame]`.
   - In `shapePaletteGroups(id)`: keep `id === "cad3d"` unchanged (zero freehand tools); for ALL 15 non-`cad3d` workspaces, remove the `workspaceById(id).design` gate on `Tool.Freehand`, append any `FREEHAND_SHAPES` item not already in `PRIMARY_TOOLS[id]`, and categorize them under `"Freehand"` (first open-by-default group in `"freehand"`, collapsible `"Freehand"` group in the other 14 modes, zero duplicate tools).
   - Update `searchPaletteShapes` (`shape-search.ts`) so queries `"freehand"`, `"pen"`, `"marker"`, `"highlighter"`, `"eraser"`, `"write"`, `"sketch"` match in all 15 non-`cad3d` workspaces and never in `"cad3d"`.
   - Update `ShapePalette.tsx`: `Tool.FreehandBox` supports click-to-place and drag-and-drop; `isFreehandTool` items select on click with clear shortcut tooltips.
3. `packages/ui-solid/src/page-kind-ui.ts` & `apps/desktop/src/shell/workspace.ts` (imitate `newPageOptionsFor`, `selectWorkspacePage`):
   - `newPageOptionsFor`: when `currentPage?.kind === "freehand"`, return `{ kind: "freehand", name: "Freehand <count + 1>" }`.
   - `selectWorkspacePage(editor, id)`: when `id === "freehand"`, if current page is `cad3d` switch to an existing `freehand` page else non-dedicated page else create `{ kind: "freehand", name: "Freehand" }`; otherwise stay on current non-`cad3d` page (including `bpmn`, `breadboard`, `pcb`, `erd`, `freeform`, `freehand`) and set `mode: "freehand"`. When switching a dedicated non-`cad3d` page (`bpmn`, `breadboard`, `pcb`) from `mode: "freehand"` back to its own workspace (`id === page.kind`), stay on the page and clear `mode` (`null`).

## Pitfalls

- `PALETTE_SHAPES` (`shape-palette.ts:487-508`) MUST include `...FREEHAND_SHAPES` (avoiding duplicate `Tool.Freehand` if already present); otherwise `workspaceShapes("freehand")` throws `"Missing palette shape for draw.freehand"` (`FH-P04`).
- `workspaces.test.ts` asserts `WORKSPACES[0] === "flow"`, `usecase` after `component`, duplicate-free `shapePaletteGroups`, AND at lines 78-85 loops `!entry.design` workspaces asserting `creationFor(tool)` is non-null: update lines 78-85 so `isFreehandTool(tool)` asserts `expect(creationFor(tool)).toBeNull()` alongside `tool === Tool.Select`, while `Tool.FreehandBox` still asserts `expect(creationFor(tool)).not.toBeNull()` (`FH-P04`).
- `cad-palette.test.ts` asserts `cad3d` exclusivity: NEVER leak freehand tools into `"cad3d"`.

## Tests (input -> expected)

- `packages/ui-solid/src/freehand-palette.test.ts`: loops all 15 non-`cad3d` workspaces -> every one exposes `draw.sketch` (`Tool.FreehandBox`) and `FREEHAND_TOOLS` in `shapePaletteGroups` and `searchPaletteShapes` with zero duplicates; `"cad3d"` excludes all five.
- `packages/ui-solid/src/workspaces.test.ts` & `cad-palette.test.ts`: extended for `"freehand"` workspace (incl. `isFreehandTool(tool)` `creationFor === null` branch at lines 78-85) and pass cleanly.
- `apps/desktop/src/page-workspace.test.ts`: switching to `"freehand"` from `pcb`/`bpmn`/`freeform` stays on page with `mode: "freehand"`; switching back to `"pcb"` clears mode; switching from `"cad3d"` moves to/creates a `"freehand"` page.

## Acceptance criteria

- All 15 non-`cad3d` workspaces expose freehand tools and `draw.sketch`; `"cad3d"` excludes them; page switching works per Section 6.1; all four test files and Biome pass.

## Verification

- `bunx biome check packages/ui-solid/src/workspaces.ts packages/ui-solid/src/shape-palette.ts packages/ui-solid/src/shape-search.ts packages/ui-solid/src/ShapePalette.tsx packages/ui-solid/src/page-kind-ui.ts apps/desktop/src/shell/workspace.ts packages/ui-solid/src/workspaces.test.ts packages/ui-solid/src/cad-palette.test.ts packages/ui-solid/src/freehand-palette.test.ts apps/desktop/src/page-workspace.test.ts && bun test packages/ui-solid/src/workspaces.test.ts packages/ui-solid/src/cad-palette.test.ts packages/ui-solid/src/freehand-palette.test.ts apps/desktop/src/page-workspace.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.

### 2026-11-28 implementation

- Implemented the freehand workspace, universal non-CAD palette/search, numbered pages and freehand page switching. Tests cover all workspaces, CAD exclusion, dedicated page restoration, and page creation.
- Fresh-read git blob hashes before -> after (pre-node snapshot to current):
  - `packages/ui-solid/src/workspaces.ts`: `2b0401d50a8336278efa4a747b785169e8df5081` -> `f4ec23b41f4164af31b504d7b59a9ef3a4bd82e2`
  - `packages/ui-solid/src/shape-palette.ts`: `2c55e8a9c217bf496110067f50db046719e26337` -> `d2adf6dbd0a8819f4f027cf07d042d5a59531917`
  - `packages/ui-solid/src/shape-search.ts`: `92288a790d2e70654ab0a28435ff896544f82368` -> `417b6959e2ccd0fc271c9da2b349609a389ff758`
  - `packages/ui-solid/src/ShapePalette.tsx`: `3ed2af4493585530538323fb573d22e075717dfa` -> `4e6215398897fc610d21860327a6098f53aaa22f`
  - `packages/ui-solid/src/page-kind-ui.ts`: `75d9835e539cd3a88c40e39f60c9bf9f91d97e19` -> `269384fe7c8bac927cdad781f81ce5d07145f952`
  - `apps/desktop/src/shell/workspace.ts`: `45dc0796cfb10b3a84f82d28e0cea3804616f8ca` -> `3644b37dc5a3fdf9280250277589366dc8a7c1d7`
  - `packages/ui-solid/src/workspaces.test.ts`: `ef3cc6881bd0c8db648105edded87af9d256d8df` -> `0bb63696c9d8b5b163ff63021de383f8cb82e8f0`
  - `packages/ui-solid/src/cad-palette.test.ts`: `d6ec6a188aae49117afbad1918d24938a3acf02d` -> `d6ec6a188aae49117afbad1918d24938a3acf02d`
  - `packages/ui-solid/src/freehand-palette.test.ts`: `e69de29bb2d1d6434b8b29ae775ad8c2e48c5391` -> `d98f7448e7ed4087c364c2638815a39ce9418414` (new)
  - `apps/desktop/src/page-workspace.test.ts`: `8182ba410ef2ffa4fe4a87919acef382696111dd` -> `c1282206690e2ae6f250af923d8bd0187378c529`
  - Plan before append: `48fec793552952bfd28219b0cdc2ff977f706a31`; after hash recorded in `tmp/freehand-s983/freehand-08-ui-workspaces/plan-edit.json`.
- Assigned Biome and Bun gate: exit 0, 24 passed, 0 failed; `tmp/freehand-s983/freehand-08-ui-workspaces/gate-final.log`. UI-only strict noUncheckedIndexedAccess typecheck: exit 0. Desktop-inclusive strict check: exit 2 due to five diagnostics in unchanged `compare-dialog.ts`, `CompareDialog.tsx`, and `pdf-export.ts`; see `typecheck-attempt.log`. These files are outside this plan's ownership.
- Formal review and integration verification remain downstream.
