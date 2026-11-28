# freehand-15a-ui-toolbar-pages — Universal Non-CAD Toolbar Freehand Entry, Preset Bar Mount, and New Freehand Page Action

- Wave: 7 | `dependsOn`: `freehand-08-ui-workspaces`, `freehand-12-ui-views-toolbar` | Design: `design-docs/specs/design-freehand.md` (Sections 6.1 step 3, 6.3 steps 1 & 3, FH-D04)
- Owned source/tests: `packages/ui-solid/src/Toolbar.tsx`, `packages/ui-solid/src/PageList.tsx`, `packages/ui-solid/src/freehand-toolbar.test.ts` (new), `packages/ui-solid/src/test-dom/freehand-toolbar.dom.tsx` (new)
- Plan file: `impl-plans/active/freehand-15a-ui-toolbar-pages.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Expose a dedicated, keyboard-reachable `"Freehand"` menu trigger in `Toolbar.tsx`'s primary bar from `Tool.Select` across all 15 non-`cad3d` modes (`FH-D04`), mount `<FreehandToolbar>` contextually, and add `"New freehand page"` actions to `Toolbar.tsx` and `PageList.tsx`.
Non-goals: do not edit `Canvas.tsx`, `FreehandInput.tsx`, `pointer.ts`, or `keyboard.ts` (owned in parallel by Wave 7 `freehand-15b-ui-canvas-input`); do NOT mutate `TOOL_MENUS` (pinned by `Toolbar.test.ts:3-42` and `bpmn-palette.test.ts:188-225` and consumed by `DIAGRAM_TOOLS` at `Toolbar.tsx:213-218`); do not edit `test-dom/setup.ts` or `bunfig.toml`.

## Changes

1. `packages/ui-solid/src/Toolbar.tsx` (imitate `BPMN_TOOL_MENU` at `Toolbar.tsx:67-100` and existing `trigger`/`triggerKey`/`menuKey` helpers):
   - Export a dedicated `FREEHAND_TOOL_MENU` (following `BPMN_TOOL_MENU`) containing `Pen (P)` (`Tool.Freehand`), `Marker (M)` (`Tool.FreehandMarker`), `Highlighter (K)` (`Tool.FreehandHighlighter`), `Eraser (E)` (`Tool.FreehandEraser`), and `Freehand write (S)` (`Tool.FreehandBox`), leaving `TOOL_MENUS` completely unchanged (`FH-P01`: narrow intentional divergence from `design-freehand.md:615` so pinned `TOOL_MENUS` tests and `DIAGRAM_TOOLS` stay intact).
   - In `nodetto-toolbar-primary`, render a dedicated `"Freehand"` menu trigger button (`aria-label="Freehand tools"`, `aria-haspopup="menu"`, `aria-expanded={open() === "freehand"}`) driven by `FREEHAND_TOOL_MENU` whenever `shapeEntriesEnabled() && workspace().id !== "cad3d"` — independent of `workspace.design`, `comprehensive()`, active tool (`Tool.Select`), or `activeSketchId` (`FH-D04`), with each `role="menuitem"` disabled via `!canUseTool(item.tool, readOnly())`.
   - Do NOT render this trigger on `cad3d` pages or when `workspace().id === "cad3d"`.
   - Also render a `"Freehand"` section inside the Actions menu from `FREEHAND_TOOL_MENU` whenever `shapeEntriesEnabled()`, and add a `"New freehand page"` action (disabled when `readOnly`) creating `{ kind: "freehand", name: "Freehand <N>" }`.
   - Mount `<FreehandToolbar>` when `shapeEntriesEnabled() && workspace().id !== "cad3d"` AND (`workspace().id === "freehand"` OR `isFreehandTool(props.tool)` OR `freehandUiState(props.editor).activeSketchId() !== null`).
2. `packages/ui-solid/src/PageList.tsx` (imitate existing new-page menu/button actions):
   - Add `"New freehand page"` action (disabled when `readOnly()`) creating `{ kind: "freehand", name: "Freehand <N>" }`.
3. `packages/ui-solid/src/freehand-toolbar.test.ts` & `packages/ui-solid/src/test-dom/freehand-toolbar.dom.tsx` (new; imitate `packages/ui-solid/src/cad-palette.test.ts:59-75` and `PageList.test.tsx`):
   - Spawn `test-dom/freehand-toolbar.dom.tsx` via `Bun.spawnSync` with `--conditions=browser --config=./test-dom/bunfig.toml --preload ./test-dom/setup.ts` (`FH-P02`).
   - Render `<Toolbar>` across ALL 15 non-`cad3d` workspaces with `tool = Tool.Select` and `activeSketchId = null`: open the `"Freehand"` trigger via keyboard (`Enter`/`ArrowDown`), activate `Pen` and `Freehand write`, and assert tool switches cleanly.
   - Verify `"Freehand"` trigger is absent on `cad3d`, items are disabled when `editor.readOnly === true`, `<FreehandToolbar>` appears when in `freehand` workspace or when an ink tool is active, and `"New freehand page"` creates a `kind: "freehand"` page in both `Toolbar` and `PageList`.

## Pitfalls

- NEVER mutate `TOOL_MENUS` `"insert"` (`FH-P01`): both `Toolbar.test.ts` and `bpmn-palette.test.ts` assert exact `toEqual` on `TOOL_MENUS`, and `DIAGRAM_TOOLS` derives from it. Use dedicated `FREEHAND_TOOL_MENU` matching `BPMN_TOOL_MENU`.
- Do NOT gate the `"Freehand"` toolbar trigger on `comprehensive()` or `workspace().design` (`FH-D04`: PCB, BPMN, ERD, Breadboard, UML, Sequence, State, Flowchart, etc. MUST show it directly from `Tool.Select`).
- Run `Toolbar.test.ts` and `bpmn-palette.test.ts` (both read-only) in verification to prove zero regression.

## Tests (input -> expected)

- `freehand-toolbar.test.ts` (+ `test-dom/freehand-toolbar.dom.tsx`):
  - All 15 non-`cad3d` workspaces from `Tool.Select` -> keyboard opens `"Freehand"` menu and selects `Tool.Freehand` and `Tool.FreehandBox`.
  - `cad3d` workspace -> no `"Freehand"` trigger rendered; `readOnly: true` -> menu items disabled.
  - `"New freehand page"` in `Toolbar` and `PageList` -> adds page with `kind: "freehand"`.
- `Toolbar.test.ts` & `bpmn-palette.test.ts`: existing `TOOL_MENUS` assertions continue passing unedited.

## Acceptance criteria

- Dedicated `FREEHAND_TOOL_MENU` drives the universal non-`cad3d` Toolbar keyboard entry and Actions section while `TOOL_MENUS` stays unchanged; `<FreehandToolbar>` mounts contextually; `"New freehand page"` works; `freehand-toolbar.test.ts`, `Toolbar.test.ts`, `bpmn-palette.test.ts`, and Biome pass.

## Verification

- `bunx biome check packages/ui-solid/src/Toolbar.tsx packages/ui-solid/src/PageList.tsx packages/ui-solid/src/freehand-toolbar.test.ts packages/ui-solid/src/test-dom/freehand-toolbar.dom.tsx && bun test packages/ui-solid/src/freehand-toolbar.test.ts packages/ui-solid/src/Toolbar.test.ts packages/ui-solid/src/bpmn-palette.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.
