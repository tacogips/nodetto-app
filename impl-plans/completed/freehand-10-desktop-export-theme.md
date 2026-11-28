# freehand-10-desktop-export-theme — Desktop and UI Export canvasMode Forwarding

- Wave: 5 | `dependsOn`: `freehand-07-svg-export` | Design: `design-docs/specs/design-freehand.md` (Section 5.7, FH-D05)
- Owned source/tests: `packages/ui-solid/src/raster-export.ts`, `packages/ui-solid/src/inspector/AssetExportSection.tsx`, `packages/ui-solid/src/ExportDialog.tsx`, `apps/desktop/src/App.tsx`, `packages/ui-solid/src/raster-export.test.ts`
- Plan file: `impl-plans/active/freehand-10-desktop-export-theme.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Forward the active page's effective `canvasMode` (`"light" | "dark"`) from the desktop shell through `ExportDialog`, `AssetExportSection`, and `rasterExportSnapshot` into `editor.exportPageSvg`, `editor.exportSelectionSvg`, and `editor.exportArtboardSvg` so desktop SVG/PNG exports match dark and light canvas rendering 1:1 (`FH-D05`).
Non-goals: do not alter default `"light"` behavior when `canvasMode` is omitted, do not change legacy `draw.freehand` or other shapes' export output, and do not add `<FreehandToolbar>` in `App.tsx` (mounted in `Toolbar.tsx` by Wave 7).

## Changes

1. `packages/ui-solid/src/raster-export.ts` (imitate existing `rasterExportSnapshot` options):
   - Add optional `readonly canvasMode?: "light" | "dark"` to `rasterExportSnapshot` options and forward it to `editor.exportPageSvg({ padding, background, canvasMode })`, `editor.exportArtboardSvg(artboardId, { background, canvasMode })`, and `editor.exportSelectionSvg({ padding, background, canvasMode })`.
2. `packages/ui-solid/src/inspector/AssetExportSection.tsx`:
   - Accept optional `canvasMode?: "light" | "dark"` prop and pass it to `rasterExportSnapshot`.
3. `packages/ui-solid/src/ExportDialog.tsx`:
   - Add optional `canvasMode?: "light" | "dark"` to `ExportDialogProps`, forward `canvasMode={props.canvasMode}` to `<AssetExportSection>`, and pass `{ canvasMode: props.canvasMode }` to `editor.exportArtboardSvg` in `exportArtboardsZip` (and any other SVG export call in `ExportDialog.tsx`).
4. `apps/desktop/src/App.tsx` (imitate existing `canvasModeFor` / `resolveCanvasMode` call used for `<Canvas>`):
   - Pass the active page's effective `canvasMode` (`canvasModeFor(currentPage?.kind, { diagram: resolveCanvasMode(canvasBackground(), resolvedTheme()), pcb: resolveCanvasMode(pcbCanvasBackground(), resolvedTheme()) })`) as `canvasMode` to `<ExportDialog>`.
5. `packages/ui-solid/src/raster-export.test.ts`:
   - Add tests verifying page, selection, and artboard SVG snapshots emit dark theme ink (`#f8fafc`) and sketch surface (`#1f2427`) when `canvasMode: "dark"`, light palette when `canvasMode: "light"` or omitted, and leave legacy `draw.freehand` (`brush === undefined`) unchanged.

## Pitfalls

- Do NOT hardcode `"light"` or read DOM theme directly inside `raster-export.ts`; always take the explicit optional `canvasMode` parameter so callers (including PCB dark canvas on light app theme) export the page's actual canvas mode.
- Keep `ExportDialogProps.canvasMode` optional so all existing desktop/web callers and tests stay backwards compatible.

## Tests (input -> expected) in `packages/ui-solid/src/raster-export.test.ts`

- `rasterExportSnapshot` with `canvasMode: "dark"` on page, selection, and artboard containing upgraded `draw.freehand` (no explicit color) and `draw.sketch` -> SVG contains `#f8fafc` ink and `#1f2427` surface.
- `rasterExportSnapshot` with `canvasMode` omitted -> defaults to light (`#1d2a2e`, `#fffdf8`); legacy `draw.freehand` stays `#1d2a2e` even in `"dark"`.

## Acceptance criteria

- Desktop `<ExportDialog>`, `<AssetExportSection>`, and `rasterExportSnapshot` forward `canvasMode` end to end; `raster-export.test.ts` and Biome pass.

## Verification

- `bunx biome check packages/ui-solid/src/raster-export.ts packages/ui-solid/src/inspector/AssetExportSection.tsx packages/ui-solid/src/ExportDialog.tsx apps/desktop/src/App.tsx packages/ui-solid/src/raster-export.test.ts && bun test packages/ui-solid/src/raster-export.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.


### 2026-11-28 implementation

Forwarded effective diagram/PCB canvas mode through desktop artwork and artboard ZIP exports, preserving optional light defaults. Added page, selection, and artboard dark/light/legacy snapshot coverage. The focused Biome and Bun gate passed 10 tests with 0 failures; formal reviews and integration remain downstream.

Fresh-read git blob hashes (before -> after):
- `packages/ui-solid/src/raster-export.ts`: `90e63e4b3894aff27dd43a9b6d168d64c3e3f982` -> `57f3f819dd201197b8e52c50f78e20b595869b69`
- `packages/ui-solid/src/inspector/AssetExportSection.tsx`: `f4f2183b3c3520b8db89ac08acb2a87758009bfd` -> `34c9eaf5b8a4d430adf5704f1729ec74858139d4`
- `packages/ui-solid/src/ExportDialog.tsx`: `8603b7fb5d0a49b7124daa9659f3808b2b3204bc` -> `d9a09950542981922cff3f06f729c8e2419198ac`
- `apps/desktop/src/App.tsx`: `91332c8eb84ba7bafd919f5f74d2842c22fbe01d` -> `41635ea50629b5a2e5aadefc45be39459fcb1277`
- `packages/ui-solid/src/raster-export.test.ts`: `525d78b67d3de7160e15128daad6d4b3979bce72` -> `11cb6c1cc6e551f44d76953e54c73ffc28e70e3d`
- This plan before: `0095cbeb6349c4ed748bbc0dae783e5f375217f5`; after recorded in plan-local `plan-after.json`.

Verification: `bunx biome check packages/ui-solid/src/raster-export.ts packages/ui-solid/src/inspector/AssetExportSection.tsx packages/ui-solid/src/ExportDialog.tsx apps/desktop/src/App.tsx packages/ui-solid/src/raster-export.test.ts && bun test packages/ui-solid/src/raster-export.test.ts` (exit 0; 10 passed, 0 failed; `tmp/freehand-s983/freehand-10-desktop-export-theme/gate-final.log`).


### Review revision 2026-11-28

Corrected FH10-TI-01 import and subscribed to page revisions. Corrected FH10-TI-02 by asserting each element separately with omitted explicit upgraded ink color. The earlier App.tsx before hash is corrected to `91332c8eb84ba7bafd919f5f74d2842c22fbe01b`.

Fresh revision hashes: App.tsx `41635ea50629b5a2e5aadefc45be39459fcb1277` -> `238d5fa11222e12f6806d017698c3c78c0cb6ed6`; raster-export.test.ts `11cb6c1cc6e551f44d76953e54c73ffc28e70e3d` -> `70468b86791c1a92c1f1d054536a55e9a8a49ae1`; plan before `874b1d575701925975d10b5c15dfb1d7f45421e0` (after in revision-plan-after.json). Other owned source hashes unchanged: `packages/ui-solid/src/raster-export.ts` `57f3f819dd201197b8e52c50f78e20b595869b69`, `packages/ui-solid/src/inspector/AssetExportSection.tsx` `34c9eaf5b8a4d430adf5704f1729ec74858139d4`, `packages/ui-solid/src/ExportDialog.tsx` `d9a09950542981922cff3f06f729c8e2419198ac`.

Focused Biome and Bun gate: exit 0, 10 passed, 0 failed (`tmp/freehand-s983/freehand-10-desktop-export-theme/revision-gate.log`). Exact requested strict TypeScript command: exit 2, eight diagnostics in out-of-scope `apps/desktop/src/cad/engine.ts`, `packages/ui-solid/src/compare-dialog.ts`, `packages/ui-solid/src/CompareDialog.tsx`, and `packages/ui-solid/src/pdf-export.ts`; no owned-file diagnostics (`tmp/freehand-s983/freehand-10-desktop-export-theme/revision-typecheck.log`). Resolution of these dependencies and a clean rerun remain required.
