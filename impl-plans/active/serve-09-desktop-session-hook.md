# serve-09-desktop-session-hook

- Wave 1, `dependsOn: []`.
- Design source: `design-docs/specs/design-serve-mode.md` (§5.2 autosave note, §7.2, §10, §11).
- Owned `writePaths`: `apps/desktop/src/file/backend.ts`, `apps/desktop/src/file/session.ts`, `apps/desktop/src/file/backend.test.ts`, `apps/desktop/src/file/session.test.ts`, `impl-plans/progress/serve-09-desktop-session-hook.md`, `tmp/serve-s1013/serve-09-desktop-session-hook`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Add the minimal, backwards-compatible per-operation `WriteDocumentOptions` (`{ createOnly?: boolean }`) hook to `FileBackend.writeDocument` and `DocumentSession` so the first managed autosave carries create-only intent without affecting explicit Save As, established-file saves, or Tauri desktop behavior.
Non-goals: do not implement `serve-backend.ts`, `WorkspaceFileDialog.tsx`, `main.tsx`, `App.tsx`, or any Rust/Tauri code.

## Exact File-Level Changes

1. `apps/desktop/src/file/backend.ts`:
   - Export `export interface WriteDocumentOptions { readonly createOnly?: boolean; }`.
   - Update `FileBackend.writeDocument(path: string, contents: string, options?: WriteDocumentOptions): Promise<void>;`.
   - Keep `createTauriBackend().writeDocument` and `createUnavailableBackend().writeDocument` ignoring optional `options` (zero Tauri IPC signature changes).
2. `apps/desktop/src/file/session.ts` (imitate existing `performAutomaticSave` / `write` / `performWrite` lines 545-685):
   - In `performAutomaticSave()`: compute `firstSave = this.current.filePath === null` before awaiting `autosavePath`, then AFTER `autosavePath` resolves check whether `this.current.filePath === null` STILL holds. Only pass `createOnly = (this.current.filePath === null)` to `this.write(path, true, createOnly)`.
   - In `write(path, automatic = false, createOnly = false)` and `performWrite(requestedPath, generation, answering, automatic, createOnly)`:
     - When `performWrite` runs, re-evaluate `const effectiveCreateOnly = createOnly && automatic && this.current.filePath === null;`. If an explicit Save As established `this.current.filePath` while this automatic write was queued, `effectiveCreateOnly` MUST become `false`!
     - Call `await this.backend.writeDocument(path, text, effectiveCreateOnly ? { createOnly: true } : undefined)` — or omit the 3rd arg when `!effectiveCreateOnly` so existing mock assertions checking 2 arguments stay 100% green!
   - When `writeDocument` rejects (e.g., HTTP 409 collision on first managed autosave), preserve existing `DocumentSession.fail()` error path: `this.current.filePath` remains `null`, `dirty` remains `true`, `status` returns to `"idle"` (matching `SessionStatus = "idle" | "loading" | "saving"` in `session-types.ts`; do NOT modify `session-types.ts`), and `error` holds the non-null failure message for recovery.
3. `apps/desktop/src/file/backend.test.ts` & `apps/desktop/src/file/session.test.ts`:
   - Add tests verifying the new per-operation `createOnly` behavior while keeping all existing tests green without relaxing assertions.

## Pitfalls & Invariants

- Existing tests spy on `writeDocument(path, text)` with two args; when `effectiveCreateOnly` is `false`, invoke `this.backend.writeDocument(path, text)` with two arguments (NOT `(path, text, undefined)` if spies inspect `arguments.length` or call tuples).
- Never track create-only intent in a pathname set; an abandoned `autosavePath` allocation (e.g., switching save mode to `"manual"` while `autosavePath` is pending) followed by explicit Save As to that same pathname MUST call `writeDocument(path, text)` without `createOnly`.
- Explicit `save()` and `saveAs()` must NEVER pass `{ createOnly: true }`.

## Tests (input -> expected)

- Untitled doc in autosave mode -> first `performAutomaticSave` calls `writeDocument(allocatedPath, text, { createOnly: true })`; subsequent autosave after `filePath` is established omits `createOnly`.
- First managed autosave fails with `"file already exists"` -> `session.state().filePath === null`, `dirty === true`, `status === "idle"`, and `session.state().error` contains `"file already exists"`.
- Abandoned `autosavePath` allocation (switch to `"manual"` while pending) then explicit `saveAs` picking that exact pathname -> `writeDocument` called WITHOUT `createOnly`, succeeds.
- Queued first managed autosave overtaken by explicit `saveAs` before `performWrite` executes -> `performWrite` drops `createOnly` and writes to the established path without `{ createOnly: true }`.
- `createTauriBackend()` / `createUnavailableBackend()` accept optional 3rd arg with unchanged behavior.

## Verification

- `mkdir -p tmp/serve-s1013/serve-09-desktop-session-hook`
- `bun test apps/desktop/src/file/backend.test.ts apps/desktop/src/file/session.test.ts apps/desktop/src/file/session-concurrency.test.ts > tmp/serve-s1013/serve-09-desktop-session-hook/test.log 2>&1`
- `bunx biome check apps/desktop/src/file/backend.ts apps/desktop/src/file/session.ts apps/desktop/src/file/backend.test.ts apps/desktop/src/file/session.test.ts > tmp/serve-s1013/serve-09-desktop-session-hook/biome.log 2>&1`

## Acceptance Criteria & Progress Log

- All existing and new tests in `backend.test.ts`, `session.test.ts`, and `session-concurrency.test.ts` pass; biome check exits 0.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-09-desktop-session-hook.md`.
