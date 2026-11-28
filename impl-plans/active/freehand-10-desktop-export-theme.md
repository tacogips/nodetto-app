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
