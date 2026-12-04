# serve-04a-bun-fs

- Wave 3, `dependsOn: ["serve-03-bun-policy-args"]`.
- Design source: `design-docs/specs/design-serve-mode.md` (§4.1, §5.1, §5.2, §8.1, §10, §11) and `design-docs/specs/design-formal-verification.md` (§3 B9).
- Owned `writePaths`: `apps/cli/src/serve-fs.ts`, `apps/cli/src/serve-fs.test.ts`, `impl-plans/progress/serve-04a-bun-fs.md`, `tmp/serve-s1013/serve-04a-bun-fs`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Implement kernel-enforced, operation-bound workspace and static-asset filesystem operations for the Bun CLI (`serve-fs.ts`) via built-in `bun:ffi` (zero external packages) across macOS, Linux, and Windows, plus in-memory recent files, autosave path allocation, content-addressed attachments, and deterministic boundary regressions in `serve-fs.test.ts`.
Non-goals: do not implement `serve-watch.ts`, `serve-server.ts`, or Rust files; do not use pathname `node:fs` mutations (`mkdirSync`, `openSync`, `readdirSync`, `renameSync`, `linkSync`, `unlinkSync`) on workspace/asset paths after startup pinning.

## Exact File-Level Changes

1. `apps/cli/src/serve-fs.ts`:
   - Export `ServeFsError` (`status: 400 | 403 | 404 | 409 | 413`, `message: string`), `DirFdOps` seam interface, `ServeWorkspaceFs`, `createServeWorkspaceFs({ workspaceRoot, assetsDir, initialFile, ops? })` returning methods:
     - `activateProcessSandbox(): void` (activates Linux outer Landlock ruleset on `root_fd` read-write and `assets_fd` read-only after `--open` launch; no-op on macOS/Windows)
     - `readStaticAsset(assetRel: string): { bytes: Uint8Array; contentType: string }` (route root = `assets_fd`/`assets_handle`, NEVER `root_fd`)
     - `listDirectory(relDir: string): WorkspaceEntry[]` (independent open directory description, NEVER `dup(root_fd)`; skips dot-prefixed entries and symlinks; sorts dirs-first then name)
     - `readDocumentText(relPath: string): string` & `readDocumentBytes(relPath: string): Uint8Array` (32 MiB cap; missing -> 404 `"file not found: <relPath>"`)
     - `writeDocument(relPath: string, text: string, options?: { createOnly?: boolean }): Promise<void>` (32 MiB cap; atomic replacement or create-only -> 409 on collision)
     - `allocateAutosavePath(name?: string | null): string` (unique workspace-root `.jsonl` without creating placeholder file)
     - `readAttachment(documentPath: string, relative: string): Uint8Array` (confined to BOTH `<docDir>` and workspace root)
     - `storeAttachment(documentPath: string, extension: string, bytes: Uint8Array): Promise<string>` (`1..=32 MiB`, allowed extension set from §5.2, SHA-256 content-addressed at `artifacts/<sha256>.<ext>`, identical collision -> `200`, differing bytes -> `409`, symlink/escape -> `403`)
     - `listRecent()`, `addRecent(relPath)`, `removeRecent(relPath)` (in-memory, seeded with `initialFile`, limit `10`)
     - `close(): void`
   - OS kernel confinement backends (zero external packages, `bun:ffi`):
     - **macOS (`libSystem.B.dylib`)**: root-anchored `openat` (`O_NOFOLLOW_ANY | O_RESOLVE_BENEATH`), independent `openat(root_fd, dir_or_dot, O_RDONLY | O_DIRECTORY | O_NOFOLLOW_ANY | O_RESOLVE_BENEATH | O_CLOEXEC)` + `fdopendir`, root-staged `mkdirat(root_fd, tmpDir, 0o755)` + `renameatx_np(root_fd, tmpDir, root_fd, prefix, RENAME_EXCL | RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH)`, root-staged temp file + `renameatx_np(root_fd, tmp, root_fd, relPath, RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH [| RENAME_EXCL])`, cleanup `unlinkat(root_fd, tmp, AT_SYMLINK_NOFOLLOW_ANY | AT_RESOLVE_BENEATH)`.
     - **Linux (`libc.so.6` kept open for process lifetime)**: startup outer Landlock (`prctl(PR_SET_NO_NEW_PRIVS, 1)` + `landlock_create_ruleset` / `landlock_add_rule` / `landlock_restrict_self`; fail closed if Landlock unavailable), `openat2(route_root_fd, rel, RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)`, `renameat2(parent_fd, tmp, parent_fd, leaf, 0 | RENAME_NOREPLACE)` (`linkat`+`unlinkat` fallback on `EINVAL`/`ENOSYS`), and for `POST /api/attachments` execute directory creation, staging, commit, collision read, and cleanup inside a single-use in-memory `Blob` `Worker` receiving pre-resolved `CFunction` `libc` pointers via `postMessage` that stacks TWO Landlock layers (`root_fd` ∩ `doc_dir_fd`) and terminates immediately.
     - **Windows (`ntdll.dll` / `kernel32.dll`)**: `CreateFileW(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)`, intermediate dir handles omitting `FILE_SHARE_DELETE`, `NtCreateFile(FILE_OPEN_REPARSE_POINT)`, fresh handle `NtQueryDirectoryFile`, `GetFinalPathNameByHandleW(..., VOLUME_NAME_NT)`, `SetFileInformationByHandle(FileRenameInfo ReplaceIfExists true/false)` + `FileDispositionInfo` cleanup.
2. `apps/cli/src/serve-fs.test.ts`: real-filesystem and `DirFdOps` seam regressions per §11.

## Pitfalls & Invariants

- NEVER pass `dup(root_fd)` to `fdopendir`; always open a fresh directory description (`openat(root_fd, ".", ...)` / `openat2` / fresh `NtCreateFile`).
- Inspect destination leaf via no-follow open before replacement commit to reject pre-existing symlinks and directories with `403`.
- Always close intermediate fds/handles in `finally` blocks to prevent fd leaks.
- On Linux tests, run workspace Landlock relocation tests inside a dedicated `Blob` `Worker` or child process so `bun test` itself is not permanently Landlocked.

## Tests (input -> expected)

- Ancestor swapped to symlink targeting outside sentinel right before commit via `DirFdOps` hook -> `403`, sentinel unread & untouched.
- Outside-workspace relocation of `nested/` right after temp write/`fsync` and before commit -> `403`, relocated outside file untouched (live XNU on macOS; Landlock worker/subprocess on Linux; non-`FILE_SHARE_DELETE` on Windows).
- Sibling-document-directory attachment relocation (`docA/artifacts` -> `docB/artifacts` still inside workspace) right before attachment commit -> `403`, `docB/artifacts` untouched; ordinary attachment store + identical `200` / differing `409` collisions succeed.
- Sibling `assetsDir` outside `workspaceRoot` -> `readStaticAsset` succeeds; cross-root reads fail `403`.
- Consecutive and overlapping `listDirectory("")` calls -> identical sorted entries.
- Dangling leaf symlink -> `403`; attachment symlink into sibling doc dir -> `403`; `createOnly: true` collision -> `409` preserving competing file bytes.

## Verification

- `mkdir -p tmp/serve-s1013/serve-04a-bun-fs`
- `bun test apps/cli/src/serve-fs.test.ts > tmp/serve-s1013/serve-04a-bun-fs/test.log 2>&1`
- `bunx biome check apps/cli/src/serve-fs.ts apps/cli/src/serve-fs.test.ts > tmp/serve-s1013/serve-04a-bun-fs/biome.log 2>&1`

## Acceptance Criteria & Progress Log

- All confinement, relocation, listing, attachment, and create-only tests pass; biome check exits 0.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-04a-bun-fs.md`.
