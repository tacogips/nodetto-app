# serve-06-native-fs

- Wave 3, `dependsOn: ["serve-05-native-deps-policy"]`.
- Design source: `design-docs/specs/design-serve-mode.md` (§4.1, §5.1, §5.2, §8.2, §10, §11) and `design-docs/specs/design-formal-verification.md` (§3 B9).
- Owned `writePaths`: `apps/cli/native/src/serve_fs.rs`, `apps/cli/native/src/main.rs`, `impl-plans/progress/serve-06-native-fs.md`, `tmp/serve-s1013/serve-06-native-fs`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Implement kernel-enforced, operation-bound workspace and static-asset filesystem operations for native Rust `nodetto-cli` (`serve_fs.rs`) using `libc` on Unix (macOS XNU `*_NOFOLLOW_ANY|*_RESOLVE_BENEATH`, Linux stacked Landlock + `openat2`/`renameat2`) and `windows-sys` on Windows, wire `mod serve_fs;` in `main.rs`, and prove confinement through commit with unit regressions.
Non-goals: do not implement `serve_watch.rs` or `serve.rs`; NEVER call `nodetto_native::fs::write_atomic`, `write_selected_file_atomic`, or `nodetto_native::attachments::read` from serve mode; do not edit `Cargo.toml` or `Cargo.lock`.

## Exact File-Level Changes

1. `apps/cli/native/src/serve_fs.rs`:
   - Export `ServeFsError { status: u16, message: String }`, `WorkspaceEntry`, `RecentEntry`, `ServeWorkspaceFs`:
     - `ServeWorkspaceFs::open(workspace_root: &Path, assets_dir: &Path, initial_file: Option<String>) -> Result<Self, ServeFsError>` (pins `root_fd`/`assets_fd` or `root_handle`/`assets_handle` once at startup)
     - `activate_process_sandbox(&self) -> Result<(), ServeFsError>` (installs Linux outer Landlock domain on `root_fd` read-write + `assets_fd` read-only after `--open`; no-op on macOS/Windows)
     - `read_static_asset(&self, asset_rel: &str) -> Result<(Vec<u8>, &'static str), ServeFsError>` (anchored to `assets_fd`/`assets_handle` only)
     - `list_directory(&self, rel_dir: &str) -> Result<Vec<WorkspaceEntry>, ServeFsError>` (independent open directory description, NEVER `dup(root_fd)`)
     - `read_document_text(&self, rel_path: &str) -> Result<String, ServeFsError>` & `read_document_bytes(&self, rel_path: &str) -> Result<Vec<u8>, ServeFsError>` (32 MiB cap; 404 `"file not found: <rel>"`)
     - `write_document(&self, rel_path: &str, text: &str, create_only: bool) -> Result<(), ServeFsError>` (32 MiB cap; atomic replacement or create-only -> 409 on collision)
     - `allocate_autosave_path(&self, name: Option<&str>) -> Result<String, ServeFsError>` (unique workspace-root `.jsonl`, no placeholder)
     - `read_attachment(&self, doc_path: &str, relative: &str) -> Result<Vec<u8>, ServeFsError>`
     - `store_attachment(&self, doc_path: &str, ext: &str, bytes: &[u8]) -> Result<String, ServeFsError>` (allowed ext set, `1..=32 MiB`, SHA-256 content-addressed, identical -> `Ok`, differing -> `409`, symlink/escape -> `403`)
     - `list_recent`, `add_recent`, `remove_recent` (in-memory `Mutex<Vec<RecentEntry>>`, limit `10`)
   - OS kernel confinement implementations:
     - **macOS (`cfg(target_os = "macos")`, `libc`)**: root-anchored `openat` (`O_NOFOLLOW_ANY | O_RESOLVE_BENEATH`), independent `openat(root_fd, dir_or_dot, ...)` + `fdopendir`, root-staged `mkdirat(root_fd, tmp_dir, 0o755)` + `renameatx_np(root_fd, tmp_dir, root_fd, prefix, RENAME_EXCL | RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH)`, root-staged temp + `renameatx_np(root_fd, tmp, root_fd, rel_path, RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH [| RENAME_EXCL])`, cleanup `unlinkat(root_fd, tmp, AT_SYMLINK_NOFOLLOW_ANY | AT_RESOLVE_BENEATH)`.
     - **Linux (`cfg(target_os = "linux")`, `libc::syscall`)**: outer Landlock ruleset (`prctl(PR_SET_NO_NEW_PRIVS, 1)` + `landlock_create_ruleset`/`landlock_add_rule`/`landlock_restrict_self`; fail closed if unavailable), `openat2(route_root_fd, rel, RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)`, `renameat2(parent_fd, tmp, parent_fd, leaf, 0 | RENAME_NOREPLACE)` (`linkat`+`unlinkat` fallback on `EINVAL`/`ENOSYS`), and for `store_attachment` execute mkdir/staging/commit/collision-read/cleanup inside a single-use `std::thread::spawn` stacking TWO Landlock domains (`root_fd` ∩ `doc_dir_fd`) before exiting.
     - **Windows (`cfg(windows)`, `windows-sys`)**: `CreateFileW(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)`, intermediate dir handles omitting `FILE_SHARE_DELETE`, `NtCreateFile(FILE_OPEN_REPARSE_POINT)`, fresh `NtQueryDirectoryFile`, `GetFinalPathNameByHandleW(..., VOLUME_NAME_NT)`, `SetFileInformationByHandle(FileRenameInfo ReplaceIfExists true/false)` + `FileDispositionInfo` cleanup.
   - `#[cfg(test)] mod tests`: include an injectable pre-commit hook (`#[cfg(test)]`) exercising real-filesystem relocation and symlink swap right after temp write/`fsync` and before the commit syscall!
2. `apps/cli/native/src/main.rs`: add `mod serve_fs;`.

## Pitfalls & Invariants

- Never wrap `root_fd`/`assets_fd` with `dup` for `fdopendir`; open fresh independent descriptions every time.
- On Linux tests, run workspace Landlock relocation tests inside `std::thread::spawn` so the cargo test runner thread is not permanently confined.
- Ensure `Drop` closes `root_fd`/`assets_fd` (or `OwnedFd`/`CloseHandle`) cleanly.

## Tests (input -> expected)

- Swapped ancestor symlink right before commit -> `403`, outside sentinel untouched.
- Outside-workspace relocation right before commit -> `403`, relocated outside file untouched.
- Sibling-document-directory attachment relocation (`docA/artifacts` -> `docB/artifacts` still inside workspace) right before commit -> `403`, `docB/artifacts` untouched; normal attachment store + identical `200` / differing `409` collisions succeed.
- Sibling `assets_dir` outside `workspace_root` -> static read succeeds; cross-root reads fail `403`.
- Consecutive and overlapping `list_directory("")` -> identical sorted entries; dangling leaf symlink -> `403`; `create_only` collision -> `409` preserving bytes.

## Verification

- `mkdir -p tmp/serve-s1013/serve-06-native-fs`
- `rustfmt --edition 2021 --check apps/cli/native/src/serve_fs.rs apps/cli/native/src/main.rs > tmp/serve-s1013/serve-06-native-fs/fmt.log 2>&1`
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo test -p nodetto-cli serve_fs > tmp/serve-s1013/serve-06-native-fs/test.log 2>&1`
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo clippy -p nodetto-cli --all-targets -- -D warnings -A dead_code > tmp/serve-s1013/serve-06-native-fs/clippy.log 2>&1`

## Acceptance Criteria & Progress Log

- All `serve_fs` tests, `rustfmt --check`, and `clippy -D warnings` exit 0.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-06-native-fs.md`.
