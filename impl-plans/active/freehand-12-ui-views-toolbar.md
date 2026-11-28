# freehand-12-ui-views-toolbar — Freehand UI State, Preset Bar, SketchView, and Canvas-Mode FreehandView

- Wave: 1 (continuation s985; parallel with `freehand-05a-eraser-caps-dash`) | `dependsOn`: none (accepted dependencies `freehand-03-core-algo`, `freehand-04a-core-tools`, `freehand-04b-core-sketch`, `freehand-08-ui-workspaces` landed at `7b486d5`) | Design: `design-docs/specs/design-freehand.md` (Sections 6.3 steps 2-3, 6.4 steps 1-3, FH-D05, FH-D08)
- Owned source/tests: `packages/ui-solid/src/freehand-state.ts` (new; sole writer — read by Wave 2 `freehand-13-ui-inspector`, Wave 2 `freehand-15a-ui-toolbar-pages`, and Wave 5 `freehand-15b-ui-canvas-input`), `packages/ui-solid/src/FreehandToolbar.tsx` (new), `packages/ui-solid/src/FreehandToolbar.css` (new), `packages/ui-solid/src/shapes/SketchView.tsx` (new), `packages/ui-solid/src/shapes/FreehandView.tsx`, `packages/ui-solid/src/shapes/ShapeView.tsx`, `packages/ui-solid/src/shapes/freehand-sketch-view.test.ts` (new), `packages/ui-solid/src/test-dom/freehand-views.dom.tsx` (new), `apps/desktop/src/styles/theme-tokens.test.ts`
- Plan file: `impl-plans/active/freehand-12-ui-views-toolbar.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Create per-editor freehand UI preset/edit state (`freehand-state.ts`, sole writer for downstream UI consumers), the contextual preset bar (`FreehandToolbar.tsx`/`.css` using existing CSS tokens only), `SketchView.tsx`, and canvas-mode-aware `FreehandView.tsx` / `ShapeView.tsx` while keeping legacy `draw.freehand` rendering 100% unchanged (`FH-D05`).
Non-goals: do not edit `apps/desktop/src/styles/canvas.css` (preserve `.nodetto-shape-layer` token pinning); do not edit `Toolbar.tsx`, `Canvas.tsx`, `FreehandInput.tsx`, or `Inspector.tsx` (owned by Wave 2 / Wave 5 plans); do not import `EraserMode` from `@nodetto/core` (not re-exported until Wave 4 `freehand-09-core-gesture-collab`).

## Changes

1. `packages/ui-solid/src/freehand-state.ts` (new; sole writer):
   - Export `export type FreehandEraserMode = "stroke" | "partial";` locally (structurally identical to `@nodetto/core`'s `EraserMode`, keeping Wave 1 independent of `freehand-05*` and `freehand-09-core-gesture-collab`).
   - Export `freehandUiState(editor)` (`WeakMap<Editor, FreehandUiState>`) holding reactive Solid signals for per-brush presets (`pen`, `marker`, `highlighter`: `{ color?, width, opacity, blendMode?, smoothing, streamline }`), eraser settings (`{ mode: FreehandEraserMode, radius: 12 }`), and `activeSketchId` / `setActiveSketchId` (auto-clearing if the target element is deleted, page changes, or `editor.readOnly` becomes true).
2. `packages/ui-solid/src/FreehandToolbar.tsx` & `FreehandToolbar.css` (new):
   - Contextual preset bar with keyboard-reachable `<button>`, `<input>`, `<select>` (`aria-label`, `aria-pressed`): quick tools (Select `V`, Pen `P`, Marker `M`, Highlighter `K`, Eraser `E`, Freehand write `S`); color swatches (`FREEHAND_SWATCHES` incl. `"Theme ink"`), width, smoothing, highlighter opacity + blendMode (`Normal`, `Multiply`, `Screen`), eraser mode (`Whole stroke` / `Split`) + radius, and `"Editing Freehand write"` + `"Done (Esc)"` pill when `activeSketchId()` is non-null.
   - `FreehandToolbar.css`: ONLY existing `--nodetto-*` / `--app-*` CSS custom properties — ZERO raw hex/rgb/hsl color literals! Add `FreehandToolbar.css` to `UI_SOLID_CHROME_FILES` in `apps/desktop/src/styles/theme-tokens.test.ts`.
3. `packages/ui-solid/src/shapes/FreehandView.tsx` (`FH-D05`, `FH-P5-01`):
   - Accept optional `canvasMode?: "light" | "dark"`.
   - **Legacy (`semantic.brush === undefined`)**: 100% unchanged (`#1d2a2e` fallback, existing pressure/path branches regardless of `canvasMode`).
   - **Upgraded (`semantic.brush !== undefined`)**: when `visual.style?.stroke` and `strokeGradient` are absent, resolve `canvasMode === "dark" ? "var(--nodetto-canvas-crop-line, #f8fafc)" : "var(--nodetto-ink, #1d2a2e)"` (explicit color always wins); because `ShapeView.tsx:151` already applies `visual.style?.opacity` via `layerAppearanceStyle` (`packages/ui-solid/src/shapes/visual.ts:188-196`), apply the `0.38` highlighter opacity fallback ONLY when `semantic.brush === "highlighter" && props.element.visual.style?.opacity === undefined` (NEVER re-apply explicit `visual.style.opacity` on the inner SVG/path, which would square e.g. `0.5 -> 0.25`).
4. `packages/ui-solid/src/shapes/SketchView.tsx` (new) & `packages/ui-solid/src/shapes/ShapeView.tsx` (`FH-P5-01`):
   - `ShapeView.tsx`: add optional `readonly canvasMode?: "light" | "dark"` and `readonly activeSketchId?: Accessor<ElementId | null>` (mirroring `pcbHidden` at `packages/ui-solid/src/shapes/ShapeView.tsx:60`) to `ShapeViewProps`; forward `canvasMode` to `<FreehandView>` and dispatch `element.type === "draw.sketch"` to `<SketchView element={props.element} box={props.box} canvasMode={props.canvasMode} editing={props.activeSketchId?.() === props.element.id} />`.
   - `SketchView.tsx`: accept `{ element, box, canvasMode?, editing? }`, render container rect/border (`var(--nodetto-canvas-ruler-surface, #fffdf8)`, `var(--nodetto-canvas-ruler-line, #d8d2c3)`), `<clipPath>`, O(1) 24x24 `<pattern>` pad tile (`sketchPadPatternSpec`), optional header label (`var(--nodetto-canvas-ruler-text, #596366)`), clipped strokes (default ink via `canvasMode` crop-line/ink rule; per-stroke `stroke.opacity` / highlighter `0.38` fallback only — NEVER re-apply container `visual.style?.opacity` already applied on `ShapeView.tsx:151`), and `.nodetto-sketch-editing` ring when `props.editing` is true. Explicit `fill`/`stroke`/`stroke.color` always override defaults.

## Pitfalls

- NEVER use raw color literals in `FreehandToolbar.css` (`theme-tokens.test.ts` fails on raw colors).
- NEVER use `var(--nodetto-ink)` for dark-canvas theme ink inside `.nodetto-shape-layer` (which pins `--nodetto-ink: #1d2a2e`!); use `var(--nodetto-canvas-crop-line, #f8fafc)` when `canvasMode === "dark"` (`FH-D05`).
- NEVER double-apply `visual.style?.opacity` inside `FreehandView` or `SketchView` (`ShapeView.tsx:151` already applies `layerAppearanceStyle(props.element.visual)` on the outer `.nodetto-shape` wrapper), and NEVER read a global editor singleton inside `SketchView` — consume `editing={props.activeSketchId?.() === props.element.id}` via `ShapeViewProps.activeSketchId` (`FH-P5-01`).
- Keep `FreehandView` legacy (`semantic.brush === undefined`) 100% untouched.
- **SolidJS DOM test harness (`FH-P02`)**: root `bunfig.toml` preloads `solid-js/h` SSR mode; place interactive DOM renders in `packages/ui-solid/src/test-dom/freehand-views.dom.tsx` and spawn it from `packages/ui-solid/src/shapes/freehand-sketch-view.test.ts` via `Bun.spawnSync` with `--conditions=browser --config=./test-dom/bunfig.toml --preload ./test-dom/setup.ts` (imitate `packages/ui-solid/src/cad-palette.test.ts:59-75` and `PageList.test.tsx`). Never edit `test-dom/setup.ts` or `bunfig.toml`.

## Tests (input -> expected)

- `packages/ui-solid/src/shapes/freehand-sketch-view.test.ts` + `packages/ui-solid/src/test-dom/freehand-views.dom.tsx`:
  - Inside `.nodetto-canvas.nodetto-canvas-dark` + `.nodetto-shape-layer`: upgraded `draw.freehand` (omitted color) resolves `var(--nodetto-canvas-crop-line, #f8fafc)`; legacy `draw.freehand` keeps `#1d2a2e`; explicit `#dc2626` wins; `SketchView` uses ruler surface/line/text tokens, single `<pattern>` for `dots`, and editing ring when `activeSketchId` matches.
  - `FreehandToolbar` preset changes update `freehandUiState(editor)` cleanly and `"Done (Esc)"` clears `activeSketchId`.
- `apps/desktop/src/styles/theme-tokens.test.ts`: passes with `FreehandToolbar.css` included.

## Acceptance criteria

- Views, state, and preset bar match Sections 6.3-6.4 and `FH-D05`/`FH-D08`; both tests and Biome pass.

## Verification

- `bunx biome check packages/ui-solid/src/freehand-state.ts packages/ui-solid/src/FreehandToolbar.tsx packages/ui-solid/src/FreehandToolbar.css packages/ui-solid/src/shapes/SketchView.tsx packages/ui-solid/src/shapes/FreehandView.tsx packages/ui-solid/src/shapes/ShapeView.tsx packages/ui-solid/src/shapes/freehand-sketch-view.test.ts packages/ui-solid/src/test-dom/freehand-views.dom.tsx apps/desktop/src/styles/theme-tokens.test.ts && bun test packages/ui-solid/src/shapes/freehand-sketch-view.test.ts apps/desktop/src/styles/theme-tokens.test.ts`

## Progress

2026-11-28: Implemented the per-editor state, accessible preset bar, token-only chrome, theme-aware freehand and sketch views, and browser-DOM coverage. Fresh-read pre-edit snapshots and hashes are in `tmp/freehand-s985/freehand-12-ui-views-toolbar/edits/`; final hashes are in `final-hashes.txt` there. The focused verification command above exited 0: Biome checked 9 files; Bun ran 14 tests, 14 passed, 0 failed. Complete log: `tmp/freehand-s985/freehand-12-ui-views-toolbar/final-verification.log`. Workspace typecheck and formal review remain integration and subsequent workflow responsibilities.

2026-11-29: Addressed test-integrity findings FH12-TI-01 and FH12-TI-02. Toolbar controls now follow reactive read-only state and preserve Select availability. Browser-DOM assertions cover a stored sketch across unrelated edits, read-only, page switching and deletion; highlighter and eraser settings; dark sketch ink and ruler tokens; and single application of opacity. Focused verification exited 0: Biome checked 9 files and Bun passed 14 tests with 0 failures. Current log: `tmp/freehand-s985/freehand-12-ui-views-toolbar/final-verification.log`; current file hashes: `tmp/freehand-s985/freehand-12-ui-views-toolbar/final-hashes.txt`. Independent review remains pending.

2026-11-29: Addressed FH12-ADV-01 by encoding sketch SVG definition IDs as hexadecimal Unicode code points. The browser-DOM regression verifies safe clip and pattern IDs and matching references for `sketch (1)`. Focused verification exited 0: Biome checked 9 files; Bun passed 14 tests with 0 failures. Current log and hashes are `tmp/freehand-s985/freehand-12-ui-views-toolbar/final-verification.log` and `tmp/freehand-s985/freehand-12-ui-views-toolbar/final-hashes.txt`. Independent review remains pending.
