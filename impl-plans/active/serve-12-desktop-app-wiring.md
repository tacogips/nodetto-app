# serve-12-desktop-app-wiring

- Wave 2, `dependsOn: ["serve-11-desktop-serve-backend"]` (continuation from `e9e3f23`; `serve-10-desktop-picker-dialog` is already committed on HEAD).
- Design source: `design-docs/specs/design-serve-mode.md` (§7.1, §7.2, §7.3, §11).
- Owned `writePaths`: `apps/desktop/src/main.tsx`, `apps/desktop/src/App.tsx`, `apps/desktop/src/shell/FileActions.tsx`, `apps/desktop/src/shell/DocumentStatus.tsx`, `apps/desktop/src/shell/readonly-mode.test.ts`, `impl-plans/progress/serve-12-desktop-app-wiring.md`, `tmp/serve-s1013/serve-12-desktop-app-wiring`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Wire automatic browser serve-mode detection (`detectServeMode`), the workspace file-picker dialog host (`WorkspaceFileDialog`), optional token prompt for `tokenRequired && !effectiveToken`, and read-only UX (`readonlyMode?: boolean`) into `apps/desktop`, keeping the `isTauri() === true` startup path 100% synchronous and unchanged.
Non-goals: do not alter Tauri IPC, `apps/desktop/src-tauri`, `backend.ts`, `session.ts`, `serve-backend.ts`, `WorkspaceFileDialog.tsx`, or cloud session code.

## Exact File-Level Changes

1. `apps/desktop/src/main.tsx`:
   - Keep `isTauri() === true` branch 100% synchronous and identical to existing code (`createTauriBackend()`, `createExportBackend()`, `createLaunchBackend()`, `createCliInstaller()`, `installCloseGuard(session)`).
   - When `isTauri() === false`, run async bootstrap calling `detectServeMode()`:
     - If `active === true`: resolve `effectiveToken = detection.hashToken ?? detection.bootstrap.token`; if `detection.bootstrap.tokenRequired && !effectiveToken`, prompt once via a minimal `<dialog>` token input (falling back to unavailable backend if cancelled). Create a reactive picker controller mounting `WorkspaceFileDialog` as an overlay host, instantiate `createServeFileBackend({ token: effectiveToken, readonly: detection.bootstrap.readonly, picker })`, `createServeLaunchBackend(detection.bootstrap.initialFile, window.location.search)`, and `createUnavailableExportBackend()`, and render `<App>` with `filesAvailable={true}`, `readonlyMode={detection.bootstrap.readonly}`, `launchBackend={serveLaunch}`, plus the `WorkspaceFileDialog` host.
     - If `active === false`: render `<App>` with `createUnavailableBackend()` and `createUnavailableLaunchBackend()` (exact existing behavior for `vite dev` / static preview).
2. `apps/desktop/src/App.tsx`:
   - Add optional `readonly readonlyMode?: boolean` prop to `AppProps` (default `false`, unused in Tauri).
   - When `props.readonlyMode` is `true`: force `props.session.setSaveMode("manual")` (do not persist into `localStorage`), guard Cmd/Ctrl+S and `onSave`/`onSaveAs` as no-ops, pass `readonlyMode={true}` to `FileActions` and `DocumentStatus`, AND guard `<SettingsDialog>` (`apps/desktop/src/App.tsx` lines 858-863) by passing `filesAvailable={props.filesAvailable && !props.readonlyMode}` and guarding `onSaveModeChange` with `if (props.readonlyMode) return;` so opening Settings cannot re-enable autosave while `--readonly` is active.
   - Keep Open, Reload, Recent, Export (browser download), and live SSE external-change updates active in read-only mode.
3. `apps/desktop/src/shell/FileActions.tsx`:
   - Add optional `readonly readonlyMode?: boolean` to `FileActionsProps` (default `false`). Disable Save and Save As buttons when `props.readonlyMode` is `true`.
4. `apps/desktop/src/shell/DocumentStatus.tsx`:
   - Add optional `readonly readonlyMode?: boolean` to `DocumentStatusProps` (default `false`). When `!props.isCloud && props.readonlyMode`, render `<span class="app-file-status app-readonly-badge" role="status">Read-only</span>`.
5. `apps/desktop/src/shell/readonly-mode.test.ts`: focused unit tests verifying read-only prop gating (Save/Save As disabled, Read-only badge shown, Open/Reload/Export enabled, SettingsDialog autosave toggle disabled/guarded so `--readonly` keeps autosave off without overwriting `localStorage`) and non-readonly default parity.

## Pitfalls & Invariants

- Never await anything before `render(...)` when `isTauri()` is `true` — Tauri desktop startup MUST stay synchronous.
- Never overwrite the user's saved `localStorage` save-mode preference when forcing `"manual"` in `--readonly` mode.
- Do not change existing `AppProps`, `FileActionsProps`, or `DocumentStatusProps` required fields (all additions MUST be optional with default `false`).

## Verification

- `mkdir -p tmp/serve-s1013/serve-12-desktop-app-wiring`
- `bun test apps/desktop/src/shell/readonly-mode.test.ts apps/desktop/src/file/serve-backend.test.ts apps/desktop/src/shell/WorkspaceFileDialog.test.ts > tmp/serve-s1013/serve-12-desktop-app-wiring/test.log 2>&1`
- `bunx biome check apps/desktop/src/main.tsx apps/desktop/src/App.tsx apps/desktop/src/shell/FileActions.tsx apps/desktop/src/shell/DocumentStatus.tsx apps/desktop/src/shell/readonly-mode.test.ts > tmp/serve-s1013/serve-12-desktop-app-wiring/biome.log 2>&1`

## Acceptance Criteria & Progress Log

- All tests and biome check exit 0; Tauri startup branch remains synchronous and unchanged.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-12-desktop-app-wiring.md`.

- Implementation and focused browser coverage completed; focused suite and Biome pass. Formal review and integration remain downstream; see `impl-plans/progress/serve-12-desktop-app-wiring.md`.
