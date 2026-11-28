# freehand-15a-ui-toolbar-pages — Universal Non-CAD Toolbar Freehand Entry, Preset Bar Mount, and New Freehand Page Action

- Wave: 2 (continuation s985; parallel with `freehand-05b-eraser-pressure` and `freehand-13-ui-inspector`) | `dependsOn`: `freehand-12-ui-views-toolbar` (sole writer of read dependencies `packages/ui-solid/src/freehand-state.ts` and `packages/ui-solid/src/FreehandToolbar.tsx`; accepted dependency `freehand-08-ui-workspaces` landed at `7b486d5`) | Design: `design-docs/specs/design-freehand.md` (Sections 1, 6.1 step 3, 6.3 steps 1 & 3, 9 Slice 6, FH-D04, FH-P01)
- Owned source/tests: `packages/ui-solid/src/Toolbar.tsx`, `packages/ui-solid/src/PageList.tsx`, `packages/ui-solid/src/interaction-creation.test.ts`, `packages/ui-solid/src/freehand-toolbar.test.ts` (new), `packages/ui-solid/src/test-dom/freehand-toolbar.dom.tsx` (new)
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
   - Add `"New freehand page"` action (disabled when `readOnly()`, creating `{ kind: "freehand", name: "Freehand <N>" }`). **Read-only DOM invariant (`FH-P5-04`)**: `packages/ui-solid/src/test-dom/page-list.dom.tsx:253` asserts `querySelector(".nodetto-page-list-add") === null` when `readOnly()` is true (`PageList.tsx:372-389` hides `.nodetto-page-list-add` inside `<Show when={!readOnly()}>`). Use a distinct class (e.g. `.nodetto-page-list-add-freehand`) if rendered with `disabled={readOnly()}`, or keep it inside `<Show when={!readOnly()}>` if sharing `.nodetto-page-list-add` styling — NEVER render `.nodetto-page-list-add` while `readOnly()` is true.
3. `packages/ui-solid/src/freehand-toolbar.test.ts` & `packages/ui-solid/src/test-dom/freehand-toolbar.dom.tsx` (new; imitate `packages/ui-solid/src/cad-palette.test.ts:59-75` and `PageList.test.tsx`):
   - Spawn `test-dom/freehand-toolbar.dom.tsx` via `Bun.spawnSync` with `--conditions=browser --config=./test-dom/bunfig.toml --preload ./test-dom/setup.ts` (`FH-P02`).
   - Render `<Toolbar>` across ALL 15 non-`cad3d` workspaces with `tool = Tool.Select` and `activeSketchId = null`: open the `"Freehand"` trigger via keyboard (`Enter`/`ArrowDown`), activate `Pen` and `Freehand write`, and assert tool switches cleanly.
   - Verify `"Freehand"` trigger is absent on `cad3d`, items are disabled when `editor.readOnly === true`, `<FreehandToolbar>` appears when in `freehand` workspace or when an ink tool is active, and `"New freehand page"` creates a `kind: "freehand"` page in both `Toolbar` and `PageList`.

4. `packages/ui-solid/src/interaction-creation.test.ts`:
   - Add `Tool.FreehandMarker`, `Tool.FreehandHighlighter`, and `Tool.FreehandEraser` to the `gestures` set inside `"every tool is either a gesture or a creation"`, keeping `Tool.FreehandBox` classified as creation (`creationFor(Tool.FreehandBox)` returns `{ type: "draw.sketch" }`) and leaving the exhaustive assertion intact.

## Pitfalls

- NEVER mutate `TOOL_MENUS` `"insert"` (`FH-P01`): both `Toolbar.test.ts` and `bpmn-palette.test.ts` assert exact `toEqual` on `TOOL_MENUS`, and `DIAGRAM_TOOLS` derives from it. Use dedicated `FREEHAND_TOOL_MENU` matching `BPMN_TOOL_MENU`.
- Do NOT gate the `"Freehand"` toolbar trigger on `comprehensive()` or `workspace().design` (`FH-D04`: PCB, BPMN, ERD, Breadboard, UML, Sequence, State, Flowchart, etc. MUST show it directly from `Tool.Select`).
- NEVER render an element with class `.nodetto-page-list-add` when `readOnly()` is true (`packages/ui-solid/src/test-dom/page-list.dom.tsx:253` asserts it is absent; `FH-P5-04`).
- Run `Toolbar.test.ts`, `bpmn-palette.test.ts`, and `PageList.test.tsx` (all read-only) in verification to prove zero regression.

## Tests (input -> expected)

- `freehand-toolbar.test.ts` (+ `test-dom/freehand-toolbar.dom.tsx`):
  - All 15 non-`cad3d` workspaces from `Tool.Select` -> keyboard opens `"Freehand"` menu and selects `Tool.Freehand` and `Tool.FreehandBox`.
  - `cad3d` workspace -> no `"Freehand"` trigger rendered; `readOnly: true` -> menu items disabled.
  - `"New freehand page"` in `Toolbar` and `PageList` -> adds page with `kind: "freehand"`.
- `Toolbar.test.ts`, `bpmn-palette.test.ts`, & `PageList.test.tsx`: existing `TOOL_MENUS` and `PageList` read-only assertions continue passing unedited.
- `interaction-creation.test.ts`: unchanged exhaustive `"every tool is either a gesture or a creation"` assertion passes with `Tool.FreehandMarker`, `Tool.FreehandHighlighter`, and `Tool.FreehandEraser` in `gestures` and `Tool.FreehandBox` as creation.

## Acceptance criteria

- Dedicated `FREEHAND_TOOL_MENU` drives the universal non-`cad3d` Toolbar keyboard entry and Actions section while `TOOL_MENUS` stays unchanged; `<FreehandToolbar>` mounts contextually; `"New freehand page"` works without violating the `PageList` read-only `.nodetto-page-list-add` invariant; `interaction-creation.test.ts` accounts for `Tool.FreehandMarker`, `Tool.FreehandHighlighter`, and `Tool.FreehandEraser` in `gestures` while keeping `Tool.FreehandBox` as creation; `freehand-toolbar.test.ts`, `Toolbar.test.ts`, `bpmn-palette.test.ts`, `PageList.test.tsx`, `interaction-creation.test.ts`, and Biome pass.

## Verification

- `bunx biome check packages/ui-solid/src/Toolbar.tsx packages/ui-solid/src/PageList.tsx packages/ui-solid/src/freehand-toolbar.test.ts packages/ui-solid/src/test-dom/freehand-toolbar.dom.tsx packages/ui-solid/src/interaction-creation.test.ts && bun test packages/ui-solid/src/freehand-toolbar.test.ts packages/ui-solid/src/Toolbar.test.ts packages/ui-solid/src/bpmn-palette.test.ts packages/ui-solid/src/PageList.test.tsx packages/ui-solid/src/interaction-creation.test.ts`

## Progress

2026-11-29: Implemented universal freehand menu, contextual preset bar, freehand page actions, and gesture classifications including existing CAD measure. Added browser-DOM subprocess coverage. Focused Biome and five test files: 204 passed, 0 failed; see `tmp/freehand-s985/freehand-15a-ui-toolbar-pages/final-gate.log`. Formal review and integration remain downstream. Per-edit intentions and source hashes are recorded in the plan evidence directory.
