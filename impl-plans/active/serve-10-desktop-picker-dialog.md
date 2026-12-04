# serve-10-desktop-picker-dialog

- Wave 1, `dependsOn: []`.
- Design source: `design-docs/specs/design-serve-mode.md` (§5.2 `GET /api/files`, §7.2, §7.3, §11).
- Owned `writePaths`: `apps/desktop/src/shell/WorkspaceFileDialog.tsx`, `apps/desktop/src/shell/WorkspaceFileDialog.css`, `apps/desktop/src/shell/WorkspaceFileDialog.test.ts`, `impl-plans/progress/serve-10-desktop-picker-dialog.md`, `tmp/serve-s1013/serve-10-desktop-picker-dialog`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Build the standalone browser workspace file-picker modal (`WorkspaceFileDialog`) used for Open and Save As in serve mode, with full keyboard isolation, root-confined directory navigation, filename validation, overwrite warning, and unit tests.
Non-goals: do not edit `App.tsx`, `main.tsx`, `style.css`, or `serve-backend.ts` (wired in Wave 3 `serve-12`).

## Exact File-Level Changes

1. `apps/desktop/src/shell/WorkspaceFileDialog.tsx` (imitate `apps/desktop/src/TemplateDialog.tsx` for `<dialog>`, `showModal()`, `stopPropagation()` on `keydown`/`keyup`, Escape `onCancel`, and focus restoration on cleanup):
   - Export types:
     - `WorkspaceFileEntry = { readonly name: string; readonly path: string; readonly kind: "dir" | "file"; readonly size?: number; readonly modifiedMs?: number }`
     - `WorkspaceFileListing = { readonly dir: string; readonly entries: readonly WorkspaceFileEntry[] }`
     - `WorkspaceFilePickerMode = "open" | "save"`
     - `WorkspaceFileDialogProps = { readonly mode: WorkspaceFilePickerMode; readonly defaultName?: string; readonly listFiles: (dir: string) => Promise<WorkspaceFileListing>; readonly onSelect: (relPath: string) => void; readonly onCancel: () => void }`
   - Export pure helpers (testable without DOM flakiness):
     - `parentWorkspaceDir(dir: string): string | null` (returns `null` at `""`, never navigates above workspace root)
     - `workspaceBreadcrumbs(dir: string): readonly { label: string; dir: string }[]`
     - `validateSaveFileName(raw: string): { ok: true; name: string } | { ok: false; error: string }` (trims whitespace; rejects empty, `/`, `\`, `.`, `..`, `:`, control chars `< 0x20`/`0x7F`; appends `.jsonl` when name has no extension)
     - `composeWorkspacePath(dir: string, fileName: string): string` (`dir ? `${dir}/${fileName}` : fileName`)
   - Component behavior:
     - Fetches `props.listFiles(currentDir)` on mount and directory change, showing loading/error/empty states cleanly.
     - Renders breadcrumbs + Up button (disabled at `""`), instant filter input, selectable list (dirs first, Enter/double-click navigates into dir or selects file in `"open"` mode).
     - In `"save"` mode: renders filename input pre-filled from `defaultName`, validates via `validateSaveFileName`, shows non-blocking inline warning `"File already exists and will be overwritten"` when matching an existing file in the current directory, and calls `props.onSelect(composeWorkspacePath(currentDir, valid.name))` on confirm.
2. `apps/desktop/src/shell/WorkspaceFileDialog.css` (imitate `apps/desktop/src/TemplateDialog.css` using existing CSS custom properties for light/dark theme compatibility).
3. `apps/desktop/src/shell/WorkspaceFileDialog.test.ts`: comprehensive unit tests for pure helpers + dialog interaction logic.

## Pitfalls & Invariants

- `onKeyDown` and `onKeyUp` on `<dialog>` MUST call `event.stopPropagation()` so canvas hotkeys do not fire while typing a filename or filter.
- `onCancel` on `<dialog>` MUST call `event.preventDefault()` and `props.onCancel()` so Escape resolves the picker Promise with `null`.
- Never allow navigating above `""` (`parentWorkspaceDir("") === null`).
- Do not touch `apps/desktop/src/style.css` or `TemplateDialog.tsx`.

## Tests (input -> expected)

- `parentWorkspaceDir("")` -> `null`; `parentWorkspaceDir("a/b")` -> `"a"`; `parentWorkspaceDir("a")` -> `""`.
- `workspaceBreadcrumbs("docs/erd")` -> root `""`, `"docs"`, `"docs/erd"`.
- `validateSaveFileName("arch")` -> `{ ok: true, name: "arch.jsonl" }`; `validateSaveFileName("arch.jsonl")` -> `{ ok: true, name: "arch.jsonl" }`.
- `validateSaveFileName("../escape")`, `"a/b"`, `"a\\b"`, `"C:foo"`, `""`, `".."` -> `{ ok: false, error: ... }`.
- `composeWorkspacePath("", "a.jsonl")` -> `"a.jsonl"`; `composeWorkspacePath("sub", "a.jsonl")` -> `"sub/a.jsonl"`.

## Verification

- `mkdir -p tmp/serve-s1013/serve-10-desktop-picker-dialog`
- `bun test apps/desktop/src/shell/WorkspaceFileDialog.test.ts > tmp/serve-s1013/serve-10-desktop-picker-dialog/test.log 2>&1`
- `bunx biome check apps/desktop/src/shell/WorkspaceFileDialog.tsx apps/desktop/src/shell/WorkspaceFileDialog.css apps/desktop/src/shell/WorkspaceFileDialog.test.ts > tmp/serve-s1013/serve-10-desktop-picker-dialog/biome.log 2>&1`

## Acceptance Criteria & Progress Log

- [x] `WorkspaceFileDialog` component and pure helpers exist with exported signatures above; focused tests and biome check exit 0 (see plan-local progress).
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-10-desktop-picker-dialog.md`.
