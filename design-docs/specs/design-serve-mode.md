# Serve mode (`nodetto-cli serve`)

Status: accepted design target for branch `feat/serve-mode`. No GitHub issue number; anchored to the workflow intake and acceptance criteria for `feat/serve-mode`.

## 1. Repository boundary and scope

`nodetto-app` is the public repository. `nodetto-cli serve` is strictly a local developer and desktop-companion HTTP server that serves the built `apps/desktop` SPA and a workspace-confined local file API so users can view and edit local `.jsonl` diagrams in a web browser.

Hard boundaries:
- Never add cloud sync server code, cloud authentication/OAuth/billing logic, Cloudflare Worker/D1/R2 deployment config, or secrets.
- Additive only: `SCHEMA_VERSION` does not change. Existing Tauri desktop behavior, existing CLI commands, the MCP stdio server, and all existing tests remain unchanged.
- `packages/ir`, `packages/core`, `packages/io`, and `packages/collab` remain compatible with `noUncheckedIndexedAccess`; `packages/io` runtime code never imports `@nodetto/core`; `packages/core/src/pcb` imports only itself.

## 2. Goals and non-goals

Goals:
1. Add `nodetto-cli serve` with full parity across both the Bun CLI (`apps/cli/src`) and the native Rust CLI (`apps/cli/native`).
2. Bind to `127.0.0.1` by default, serve the built `apps/desktop` SPA (`--assets-dir` or automatic discovery), open an optional initial file, expose workspace-confined file/directory/attachment/recent/watch+SSE endpoints, enforce Host/Origin/token CSRF defense and `--readonly` mode, and shut down cleanly on `SIGINT`/`SIGTERM`.
3. Automatically detect serve mode in `apps/desktop` when running outside Tauri (`!isTauri()`), wiring a serve-mode `FileBackend`, `LaunchBackend`, SSE external-change listener, read-only UI handling, and a workspace file-picker modal (`<dialog>`) for Open and Save As, while leaving Tauri desktop and plain-browser fallback unchanged.
4. Specify and prove the core serve-mode security, confinement, bind-policy, and watch/self-write invariants in Lean 4 (`Nodetto.Serve`, documented in `design-docs/specs/design-formal-verification.md` section 6.10) with zero open statements in `Nodetto.Serve`, deterministic vectors in `formal/vectors/serve.json`, and conformance tests against both the real TypeScript (`apps/cli/src/serve-policy.ts`) and real Rust (`apps/cli/native/src/serve_policy.rs`) policy modules.
5. Document usage, security model, browser workflow, and `Nodetto.Serve` proofs in `docs/serve-mode.md`, `docs/formal.md`, and `README.md`.

Non-goals:
- Multi-user collaboration (Yjs/WebSockets), cloud accounts, TLS termination, or reverse-proxy hosting.
- Reading or writing files outside the workspace root.
- Adding a server-side export file writer (browser export uses the existing client-side download fallback when `ExportBackend.available === false`).

## 3. CLI interface and lifecycle

```text
nodetto-cli serve [path] [--host <host>] [--port <port>] [--open|--no-open] [--readonly] [--assets-dir <dir>] [--token <token>]
```

### 3.1 Arguments and flags

| Argument / Flag | Default | Validation and behavior |
| --- | --- | --- |
| `[path]` | current working directory | Optional existing directory or regular file. If omitted: `workspaceRoot = realpath(cwd)`, `initialFile = null`. If a directory: `workspaceRoot = realpath(path)`, `initialFile = null`. If a file: `realFile = realpath(path)`, `workspaceRoot = dirname(realFile)`, `initialFile = basename(realFile)` (guaranteeing `initialFile` is confined to `workspaceRoot`). Non-existent paths or non-file/non-directory entries fail with exit code `2`. |
| `--host <host>` | `127.0.0.1` | Non-empty printable non-whitespace ASCII (`1..=256` bytes). Loopback hosts are `127.0.0.1`, `localhost`, `::1`, and `[::1]` (case-insensitive; outer brackets stripped for canonical bind host). Any non-loopback host (`0.0.0.0`, `::`, LAN IP, hostname) requires an explicit `--token <token>`; omitting `--token` on a non-loopback host fails with exit code `2`. |
| `--port <port>` | `4747` | Integer in `0..=65535`. `0` asks the OS for an ephemeral free port (reported in the startup URL). Non-numeric or out-of-range values fail with exit code `2`. |
| `--open` / `--no-open` | `--no-open` | Last flag wins if both are supplied. When `--open` is active, opens the exact serialized browser URL (section 3.4) using the OS launcher without any shell or command interpreter: `/usr/bin/open` on macOS, `xdg-open` on Linux, and `rundll32.exe` with literal argv `["url.dll,FileProtocolHandler", url]` (`shell: false`) on Windows. A launcher failure writes a warning to stderr and leaves the server running. |
| `--readonly` | `false` | Blocks all filesystem-mutating API routes (`PUT /api/file`, `POST /api/attachments`, `POST /api/autosave-path`) with HTTP `403`, sets `readonly: true` in `/api/bootstrap`, and disables save/autosave controls in the browser UI. |
| `--assets-dir <dir>` | auto-discovered | Directory containing built `apps/desktop` web assets (`index.html`). See 3.2 for discovery order. |
| `--token <token>` | auto-generated on loopback | Explicit session token: `1..=256` printable non-whitespace ASCII characters (`0x21..=0x7E`). Invalid tokens fail with exit code `2`. When omitted on loopback, the server generates 32 cryptographically random bytes encoded as 64 lowercase hex characters. |
| `--help` / `-h` | — | Prints `serve` help and exits `0`. `nodetto-cli help serve` prints the same help. |

Supports `--flag value` and `--flag=value` forms for all value flags, `--` end-of-options separator, and rejecting unknown flags or more than one positional `[path]` with exit code `2`.

Native CLI `--cwd <folder> serve ...` is supported at startup in `apps/cli/native/src/main.rs` (matching `--cwd <folder> mcp`) so sandboxed builds can set the working directory explicitly before path resolution.

### 3.2 Static asset discovery (`--assets-dir`)

When locating the built `apps/desktop` SPA directory (must be an existing directory containing a regular file `index.html`):
1. If `--assets-dir <dir>` is passed: validate that `<dir>/index.html` exists; fail with exit code `2` if not (never fall back silently).
2. Else if `NODETTO_SERVE_ASSETS_DIR` environment variable is set and non-empty: validate `<env>/index.html`; fail with exit code `2` if not.
3. Else probe runtime-specific default locations in order:
   - **Bun CLI**: `<repoRoot>/apps/desktop/dist` (resolved relative to `apps/cli/src`).
   - **Native Rust `nodetto-cli`**:
     1. `<exeDir>/../share/nodetto/web` (Homebrew / Linux package layout)
     2. `<exeDir>/../Resources/web` (macOS `.app` bundle layout)
     3. `<exeDir>/web` (release archive layout)
     4. Repo checkout ancestor probe: walk up at most 5 parent directories from `<exeDir>` and select `<ancestor>/apps/desktop/dist` when both `<ancestor>/Cargo.toml` and `<ancestor>/apps/desktop/dist/index.html` exist.
4. If no valid directory is found, exit with code `2` and print:
   `Cannot locate built desktop web assets (index.html). Run "bun run build" or pass --assets-dir <dir>.`

### 3.3 Help and MCP interaction

- `apps/cli/src/help.ts` adds `serve` to `OVERVIEW` and `COMMAND_HELP.serve`.
- Both `apps/cli/src/main.ts` and `apps/cli/native/src/main.rs` intercept `serve` (when `--help` and `-h` are not present) at process startup and run the HTTP server directly, mirroring how `mcp` is dispatched.
- When `serve` is invoked without `--help`/`-h` through `runCli` (including via MCP `nodetto_cli` / `nodetto_serve`), `commands.ts` returns `EXIT_ERROR` (`2`) immediately with:
  `serve starts a long-lived HTTP server and must be run directly from the terminal, not inside MCP. Run nodetto-cli help serve for usage.`
- This preserves every existing MCP tool-discovery test (`apps/cli/src/mcp.test.ts` and `apps/cli/src/mcp-stdio.test.ts`) unchanged without risking a hanging server inside MCP stdio.

### 3.4 Startup output and graceful shutdown

Immediately after the TCP listener binds (and before opening a browser if `--open` was set), write and flush to stdout:

```text
Nodetto serve listening on http://<formattedHost>:<actualPort>/
Workspace: <canonicalWorkspaceRoot>
```

Optional additional lines when applicable:
- `Initial file: <initialFile>` (when `[path]` was a file)
- `Mode: readonly` (when `--readonly` is set)
- `Browser URL: http://<formattedHost>:<actualPort>/#token=<percentEncodedToken>` (only when bound to a non-loopback host, because `/api/bootstrap` does not disclose the token on non-loopback binds). Both the printed `Browser URL:` and the URL passed to `--open` encode `<token>` using strict RFC 3986 percent-encoding (`encodeURIComponent` in TypeScript; `percent_encoding::utf8_percent_encode(..., NON_ALPHANUMERIC)` in Rust) so punctuation-bearing valid tokens (such as `local+demo%20&a=b`) round-trip byte-for-byte without `+`-as-space mangling or shell interpretation.

IPv6 hosts are formatted with brackets (`http://[::1]:<port>/`).

On `SIGINT` or `SIGTERM` (and `Ctrl-C` on Windows):
1. Stop accepting new TCP connections.
2. Close all active SSE streams and stop the filesystem watcher cleanly (releasing file descriptors and background tasks/threads).
3. Finish or abort active connections within a 2-second grace timeout and exit with status code `0`.

## 4. Security model and pure policy layer

Every pure security, path, bind, and watch decision lives in a mirrored pure policy module:
- Lean 4 specification & proofs: `formal/Nodetto/Serve/Model.lean` and `formal/Nodetto/Serve/Theorems.lean`
- TypeScript implementation: `apps/cli/src/serve-policy.ts`
- Rust implementation: `apps/cli/native/src/serve_policy.rs`

All three share exact semantics verified by deterministic vectors in `formal/vectors/serve.json` (see `design-docs/specs/design-formal-verification.md` section 6.10).

### 4.1 Workspace path confinement and symlink rejection

1. **Logical path normalization (pure policy, proved in Lean 4)**:
   - All wire paths are workspace-relative POSIX paths (`/` separator).
   - Length is measured strictly in **UTF-8 bytes** (`maxRelPathBytes = 1024`, matching `crates/native/src/attachments.rs`): `utf8ByteLen` in Lean 4, `new TextEncoder().encode(raw).length` (or `Buffer.byteLength(raw, "utf8")`) in TypeScript, and `raw.len()` in Rust.
   - `normalizeRelPath(raw, allowEmpty)` rejects:
     - UTF-8 byte lengths `> 1024`
     - empty string when `allowEmpty = false`
     - leading `/`, trailing `/`, empty segments (`//`), backslashes `\`
     - `.` or `..` segments
     - control characters (`< 0x20`, `0x7F`) or `:` (blocking Windows drive letters and ADS colons)
   - `resolveInWorkspace(rootSegments, rawRel, allowEmpty)` produces `rootSegments ++ segs`, proved to satisfy `isWithinRoot` (component-wise prefix, so `/tmp/ws` never matches `/tmp/ws2`), and `isStrictDescendant` when `allowEmpty = false`.
   - `normalizeAttachmentPath(raw)` additionally rejects `%`, `?`, `#`, and leading/trailing ASCII whitespace on every segment (aligned with `crates/native/src/attachments.rs`), with the same `1024` UTF-8 byte cap. `resolveAttachmentInWorkspace` resolves relative to `parent(documentPath)` and is proved to stay strictly inside both the document directory and workspace root.
2. **Operation-bound physical filesystem confinement (host adapter contract in `serve-fs.ts` and `serve_fs.rs`, distinct from the Lean segment-prefix proofs)**:
   - Serve adapters MUST NOT perform check-then-mutate pathname I/O (`mkdir`, `open`, `readdir`, `rename`, `link`, `unlink` on reassembled workspace paths after separate `realpath`/`lstat` checks), and MUST NOT call helpers that resolve or follow symbolic links after the serve guard (`nodetto_native::fs::write_atomic`, `nodetto_native::fs::write_selected_file_atomic`, and `nodetto_native::attachments::read` are explicitly prohibited for serve operations). Both adapters fail closed with HTTP `403` whenever a directory or leaf is a symlink (`ELOOP`) or reparse point, is non-regular, or violates kernel-enforced root confinement.
   - **Route-selected roots (strict separation of workspace vs. static assets)**:
     - Every filesystem operation binds to its route's pinned root:
       - **Static SPA reads (`publicStatic`, §5.1)**: route root is `assets_fd` / `assets_handle` (`--assets-dir`), NEVER `root_fd`.
       - **Workspace operations (`/api/files`, `/api/file`, `/api/file-bytes`, `/api/attachments`, watch digest reads)**: route root is `root_fd` / `root_handle` (`workspaceRoot`), NEVER `assets_fd` (and attachments are additionally confined strictly beneath `<docDir>` / `doc_dir_handle`).
     - Therefore, a valid `--assets-dir` outside `workspaceRoot` (such as a sibling directory or installed share/Resources directory) serves SPA assets cleanly while remaining completely unreachable from workspace `/api/*` endpoints, and vice versa.
   - **Kernel-enforced confinement through commit on every supported platform (zero post-check commit race window)**:
     - Pinning a child directory descriptor alone preserves directory identity but not ancestry if another local process concurrently relocates that subdirectory outside the workspace. Rather than weakening the threat model, BOTH **Native Rust (`serve_fs.rs`)** and **Bun CLI (`serve-fs.ts` via built-in `bun:ffi`, zero external packages)** enforce **kernel-level confinement through the commit syscall** on all three OSes:
   - **macOS (XNU) root-anchored `*_NOFOLLOW_ANY | *_RESOLVE_BENEATH` protocol** (`libc` in Rust, `bun:ffi` `libSystem.B.dylib` in Bun):
     - **Startup pinning**: open `workspaceRoot` and `assetsDir` once at startup as pinned directory file descriptors (`root_fd`, `assets_fd`) with `O_RDONLY | O_DIRECTORY | O_CLOEXEC`. After startup, NO workspace or static-asset operation passes a workspace/asset pathname to `open`, `mkdir`, `readdir`, `rename`, `link`, or `unlink`.
     - **Kernel flags**: use XNU's `O_RESOLVE_BENEATH` (`0x1000`), `O_NOFOLLOW_ANY` (`0x20000000`), `AT_SYMLINK_NOFOLLOW_ANY` (`0x0800`), `AT_RESOLVE_BENEATH` (`0x2000`), `RENAME_EXCL` (`0x04`), `RENAME_NOFOLLOW_ANY` (`0x10`), and `RENAME_RESOLVE_BENEATH` (`0x20`). Every multi-segment relative path passed to `openat`, `renameatx_np`, or `unlinkat` is anchored directly to the route root (`assets_fd` for `publicStatic`, `root_fd` for workspace and attachments `<docDir>/<attRel>`), so the XNU VFS kernel atomically rejects any symlink in any path component AND any directory relocated outside the route root (or outside `<docDir>` for attachments) inside the VFS lock — even if relocated after all preceding checks and immediately before the commit syscall.
     - **Reads**:
       - *Static SPA reads (`publicStatic`)*: `openat(assets_fd, asset_rel, O_RDONLY | O_NOFOLLOW_ANY | O_RESOLVE_BENEATH | O_NONBLOCK | O_CLOEXEC)` + `fstat(fd)` (`S_ISREG` / `isFile()`), reading directly from `fd`.
       - *Workspace & attachment reads (documents, binary files, attachments `<docDir>/<attRel>`, watch digest reads)*: `openat(root_fd, rel_path, O_RDONLY | O_NOFOLLOW_ANY | O_RESOLVE_BENEATH | O_NONBLOCK | O_CLOEXEC)` + `fstat(fd)` (`S_ISREG` / `isFile()`), reading directly from `fd` (bounded to 32 MiB).
     - **Independent directory listing (`GET /api/files`)**: open a **fresh, independent open file description** via `scan_fd = openat(root_fd, dir_or_dot, O_RDONLY | O_DIRECTORY | O_NOFOLLOW_ANY | O_RESOLVE_BENEATH | O_CLOEXEC)` (NEVER `dup(root_fd)`, which shares the seek offset of `root_fd` and breaks repeated or overlapping listings!). Pass `scan_fd` to `fdopendir(scan_fd)` + `readdir` + `closedir`, skip dot-prefixed hidden entries (`.`, `..`, `.git`, `.DS_Store`, `.nodetto-tmp-*`), and classify each candidate entry strictly via `openat(root_fd, entry_rel_path, O_RDONLY | O_NOFOLLOW_ANY | O_RESOLVE_BENEATH | O_NONBLOCK | O_CLOEXEC)` + `fstat(entry_fd)` (skipping `ELOOP` symlinks and non-file/non-directory entries).
     - **Confined directory creation (`PUT /api/file`, `POST /api/attachments`)**: walk each directory prefix `prefix` of `parentRel` via `openat(root_fd, prefix, O_RDONLY | O_DIRECTORY | O_NOFOLLOW_ANY | O_RESOLVE_BENEATH | O_CLOEXEC)`; when `ENOENT`, stage an empty temp directory directly in `root_fd` via `mkdirat(root_fd, ".nodetto-dir-<rand>", 0o755)` and publish it atomically via `renameatx_np(root_fd, ".nodetto-dir-<rand>", root_fd, prefix, RENAME_EXCL | RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH)` (cleaning up via `unlinkat(root_fd, ".nodetto-dir-<rand>", AT_REMOVEDIR)` on error or `EEXIST`, then re-verifying `prefix` with `openat(root_fd, prefix, O_RDONLY | O_DIRECTORY | O_NOFOLLOW_ANY | O_RESOLVE_BENEATH | O_CLOEXEC)`). Because `renameatx_np` validates every prefix component beneath `root_fd` inside the XNU VFS lock, relocating a parent directory outside `root_fd` or swapping it to a symlink creates zero directories outside `root_fd` (and `EXDEV` on cross-mountpoint subtrees fails closed with `403`).
     - **Temp staging, atomic replacement, create-only publication, and cleanup**:
       - Stage a unique temp file directly in `root_fd` via `openat(root_fd, tmp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW_ANY | O_RESOLVE_BENEATH | O_CLOEXEC, 0o666)`, write + `fsync(tmp_fd)` + `close(tmp_fd)`. On any failure or collision, clean up strictly via `unlinkat(root_fd, tmp, AT_SYMLINK_NOFOLLOW_ANY | AT_RESOLVE_BENEATH)` (leaving zero temp files in any relocated subdirectory).
       - *Atomic replacement (`PUT /api/file` without `If-None-Match: *`)*: inspect destination via `openat(root_fd, rel_path, O_RDONLY | O_NOFOLLOW_ANY | O_RESOLVE_BENEATH | O_NONBLOCK | O_CLOEXEC)` + `fstat` and reject any existing symlink (`ELOOP`) or non-regular entry with `403`; commit via `renameatx_np(root_fd, tmp, root_fd, rel_path, RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH)` + `fsync` of `parent_fd` (opened via `openat(root_fd, parentRel_or_dot, O_RDONLY | O_DIRECTORY | O_NOFOLLOW_ANY | O_RESOLVE_BENEATH | O_CLOEXEC)`). Even if a concurrent actor relocates a parent directory outside `root_fd` or swaps an intermediate directory to a symlink right before `renameatx_np`, XNU aborts atomically (`ENOENT`/`ELOOP`), leaving the relocated target untouched; and POSIX/XNU `renameatx_np` never follows a final-component symlink target.
       - *Atomic create-only publication (`PUT /api/file` with `If-None-Match: *`, and new `POST /api/attachments` blobs at `<docDir>/<attRel>`)*: commit via `renameatx_np(root_fd, tmp, root_fd, rel_path, RENAME_EXCL | RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH)` + `fsync` of `parent_fd`. `RENAME_EXCL` atomically refuses to overwrite any existing regular file, directory, or symlink (`EEXIST` -> `409 Conflict` for create-only autosave; or collision byte-check via `openat(root_fd, rel_path, O_RDONLY | O_NOFOLLOW_ANY | O_RESOLVE_BENEATH | O_NONBLOCK | O_CLOEXEC)` for attachments) while enforcing both `<docDir>` and `root_fd` confinement inside the XNU VFS lock.
   - **Linux (kernel >= 5.13) Stacked Landlock VFS + `openat2` + `renameat2` protocol** (`libc` in Rust, `bun:ffi` `libc.so.6` + `CFunction` in Bun):
     - **Startup pinning & outer Landlock VFS confinement**: pin `root_fd` (`workspaceRoot`) and `assets_fd` (`assetsDir`) with `O_RDONLY | O_DIRECTORY | O_CLOEXEC`, resolve `libc` function pointers once at startup (in Bun `serve-fs.ts` via `dlopen("libc.so.6", ...)` kept open for process lifetime), spawn any `--open` browser launcher process BEFORE activating Landlock, and then install the outer unprivileged Linux **Landlock** ruleset on the server thread via raw syscalls (`prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)`, `landlock_create_ruleset`, `landlock_add_rule`, `landlock_restrict_self`; querying kernel ABI via `LANDLOCK_CREATE_RULESET_VERSION` and failing closed at startup if Landlock is unavailable):
       - Because `apps/cli/native/src/main.rs` runs on `#[tokio::main(flavor = "current_thread")]` (and spawns `notify` watchers only after Landlock is active) and Bun executes `serve-fs.ts` FFI calls and `fs.watch` synchronously on the main JS thread, restricting the main thread confines every serve filesystem syscall and watcher thread to exactly TWO `LANDLOCK_RULE_PATH_BENEATH` rules: (1) `root_fd` with `READ_FILE | WRITE_FILE | READ_DIR | REMOVE_FILE | MAKE_REG | MAKE_DIR` (+ `REFER` when ABI >= 2, + `TRUNCATE` when ABI >= 3; deliberately omitting `MAKE_SYM`, `REMOVE_DIR`, `EXECUTE`), and (2) `assets_fd` with `READ_FILE | READ_DIR` (strictly read-only).
       - Every `openat2`, `mkdirat`, `renameat2`, `linkat`, and `unlinkat` syscall is evaluated by the Linux kernel VFS (`security/landlock/fs.c`) inside the VFS lock by walking `dentry->d_parent` to verify `root_fd` ancestry — so relocating any subdirectory outside `root_fd` at ANY instant (even immediately before `renameat2`/`mkdirat`/`unlinkat`) fails atomically in the kernel with `EACCES`, preserving the relocated file untouched.
     - **Reads & independent listings**: use `openat2(route_root_fd, rel_path, { flags: O_RDONLY | O_NONBLOCK | O_CLOEXEC, resolve: RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS })` + `fstat` for static SPA (`assets_fd`) and workspace/attachment (`root_fd`, `<docDir>/<attRel>`) reads (a single `openat2(root_fd, "<docDir>/<attRel>", RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)` atomically enforces both `root_fd` and `<docDir>` with zero symlinks in one VFS lookup), and `openat2(root_fd, dir_or_dot, { flags: O_RDONLY | O_DIRECTORY | O_CLOEXEC, resolve: RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS })` -> `fdopendir` + `readdir` + `closedir` for independent directory listings (never `dup(root_fd)`).
     - **Workspace directory creation, temp creation, commit, and cleanup (`PUT /api/file`)**: walk existing prefixes via `openat2(root_fd, prefix, O_RDONLY | O_DIRECTORY | O_CLOEXEC, RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)`; create missing segments via `mkdirat(parent_fd, seg, 0o755)` (enforced inside the VFS lock by the outer `root_fd` Landlock domain) followed immediately by `openat2(root_fd, next_prefix, ...)`. Stage sibling temp files via `openat2(root_fd, joinRel(parentRel, tmp), { flags: O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, mode: 0o666, resolve: RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS })`, write + `fsync`, re-open `parent_fd` via `openat2(root_fd, parentRel_or_dot, O_RDONLY | O_DIRECTORY | O_CLOEXEC, RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)`, and commit via `renameat2(parent_fd, tmp, parent_fd, leaf, 0)` (replacement, after rejecting existing symlink/non-regular via `openat2`) or `renameat2(parent_fd, tmp, parent_fd, leaf, RENAME_NOREPLACE)` (create-only `If-None-Match: *`; falling back to Landlock-confined `linkat` + `unlinkat` only if the underlying FS returns `EINVAL`/`ENOSYS` for `RENAME_NOREPLACE`), + `fsync(parent_fd)`. Cleanup calls `unlinkat(parent_fd, tmp, 0)` (confined by the outer `root_fd` Landlock domain).
     - **Kernel-enforced owning-document-directory confinement for attachments (`POST /api/attachments`) via stacked Landlock (`root_fd` ∩ `doc_dir_fd`)**:
       - Because the outer server Landlock domain permits writes across `root_fd`, attachment mutations MUST enforce the narrower owning-document-directory boundary inside the Linux kernel VFS lock by exploiting Landlock's **per-thread, strictly monotonic domain stacking** (`docs.kernel.org/userspace-api/landlock.html#stacking-of-restrictions`):
       - Pin `doc_dir_fd` via `openat2(root_fd, docDir_or_dot, { flags: O_RDONLY | O_DIRECTORY | O_CLOEXEC, resolve: RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS })`.
       - Execute the entire attachment creation, staging, commit, collision byte-check, and cleanup inside a **short-lived, single-use OS thread** — `std::thread::spawn` in Rust (`serve_fs.rs`), or an in-memory `Blob` `Worker` (`new Worker(URL.createObjectURL(new Blob([...])))`) receiving pre-resolved `CFunction` `libc` pointers (`mainLib.symbols.<fn>.ptr`) via `postMessage` in Bun (`serve-fs.ts`, requiring zero filesystem reads or `dlopen()` inside the worker!).
       - Before performing any filesystem syscall, that single-use thread installs **two stacked Landlock domains** via `prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)` + two `landlock_restrict_self` calls:
         1. **Layer 1 (`root_fd` only)**: `LANDLOCK_RULE_PATH_BENEATH` on `root_fd` (`READ_FILE | WRITE_FILE | READ_DIR | REMOVE_FILE | MAKE_REG | MAKE_DIR` [+ `REFER` if ABI >= 2, + `TRUNCATE` if ABI >= 3]).
         2. **Layer 2 (`doc_dir_fd` only, stacked on top of Layer 1)**: `LANDLOCK_RULE_PATH_BENEATH` on `doc_dir_fd` with the same access mask.
       - Because the Linux kernel VFS intersects all stacked Landlock layers on the calling thread, EVERY syscall inside that thread — `mkdirat(doc_dir_fd, "artifacts", 0o755)`, `openat2(doc_dir_fd, "artifacts", RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)`, `openat2(doc_dir_fd, "artifacts/<tmp>", O_CREAT | O_EXCL, RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)`, `renameat2(att_dir_fd, tmp, att_dir_fd, leaf, RENAME_NOREPLACE)` (or `linkat` + `unlinkat` fallback on `EINVAL`/`ENOSYS`), collision read `openat2(doc_dir_fd, "artifacts/<leaf>", RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)`, and `unlinkat(att_dir_fd, tmp, 0)` cleanup — is permitted **IF AND ONLY IF** the target resides simultaneously beneath **BOTH** `root_fd` (Layer 1) **AND** `doc_dir_fd` (Layer 2) inside the Linux VFS lock:
         - If `docA/artifacts` is relocated to a **sibling document directory `docB/artifacts` still inside `root_fd`** at ANY instant (even immediately before `renameat2`/`linkat`/`unlinkat`), Layer 2 (`doc_dir_fd` = `docA`) denies the syscall inside the VFS lock with **`EACCES`** -> HTTP `403`, leaving `docB/artifacts` completely untouched.
         - If `docA` itself is relocated **outside `root_fd`** at ANY instant, Layer 1 (`root_fd`) denies the syscall inside the VFS lock with **`EACCES`** -> HTTP `403`, leaving the outside directory completely untouched.
       - The single-use thread/worker terminates immediately upon returning its result (`worker.terminate()` / thread join), discarding the inner stacked layers so the server main thread stays cleanly in its outer `root_fd` + `assets_fd` domain and Landlock layer count never accumulates across requests (staying well within `LANDLOCK_MAX_LAYERS = 16`). Close `doc_dir_fd` cleanly after join.
   - **Shared Windows handle-relative protocol** — enforced identically by BOTH **Native Rust (`serve_fs.rs` via `windows-sys`)** AND **Bun CLI (`serve-fs.ts` via built-in `bun:ffi` calling `ntdll.dll` / `kernel32.dll`, zero external packages)** so Bun and native Rust maintain 100% platform parity on macOS, Linux, and Windows with NO Windows exception:
     - **Startup pinning**: pin `workspaceRoot` and `assetsDir` via `CreateFileW` (`FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT`, rejecting reparse points via `GetFileInformationByHandle`).
     - **Handle-relative walk, reads, directory creation, and temp creation**: use `NtCreateFile` with `OBJECT_ATTRIBUTES { RootDirectory: route_or_parent_handle, ObjectName: single_segment }` and `FILE_OPEN_REPARSE_POINT` (opening intermediate directory handles with share mode `FILE_SHARE_READ | FILE_SHARE_WRITE` — omitting `FILE_SHARE_DELETE` so the NTFS/Win32 kernel blocks concurrent moves or deletions of pinned workspace and attachment directories through commit — and rejecting any reparse point / junction / symlink via `GetFileInformationByHandle`), verifying ancestry against the route root (`assets_handle` for `publicStatic`; `root_handle` and `doc_dir_handle` for workspace/attachments) via `GetFinalPathNameByHandleW(..., VOLUME_NAME_NT)` and reading/writing directly on the opened handle (`ReadFile` / `WriteFile` / `FlushFileBuffers`).
     - **Independent directory listing**: open a fresh, independent handle to `dir_handle` via `NtCreateFile(RootDirectory = dir_handle, ObjectName = "", FILE_DIRECTORY_FILE | FILE_OPEN_REPARSE_POINT)` and enumerate via `NtQueryDirectoryFile` so consecutive and overlapping root listings never share an offset; classify entries via handle-relative `NtCreateFile(..., FILE_OPEN_REPARSE_POINT)` skipping reparse points and dot-prefixed entries.
     - **Handle-bound commit & cleanup (`FileRenameInfo` + `FileDispositionInfo`)**: open the sibling temp file with `DELETE` access (required by `SetFileInformationByHandle`), write + `FlushFileBuffers`, verify ancestry via `GetFinalPathNameByHandleW(..., VOLUME_NAME_NT)` against `root_handle` (and `doc_dir_handle` for attachments), and commit directly on the open `tmp_handle` via Win32 `SetFileInformationByHandle(tmp_handle, FileRenameInfo, FILE_RENAME_INFO { ReplaceIfExists, RootDirectory: parent_handle, FileNameLength, FileName })`:
       - **Atomic replacement** (`PUT /api/file` without `If-None-Match: *`): `FileRenameInfo` with `ReplaceIfExists = true` (after verifying leaf is absent or regular non-reparse via `NtCreateFile(..., FILE_OPEN_REPARSE_POINT)`).
       - **Atomic create-only publication** (`PUT /api/file` with `If-None-Match: *`, and new `POST /api/attachments` blobs): `FileRenameInfo` with `ReplaceIfExists = false`. When the destination is absent, Win32 atomically renames `tmp` onto `leaf` inside `parent_handle` (no separate unlink required). When the destination already exists (regular file, directory, or reparse point), `FileRenameInfo` with `ReplaceIfExists = false` fails atomically with `ERROR_ALREADY_EXISTS` / `ERROR_FILE_EXISTS` without modifying the existing entry.
       - **Handle-bound collision & error cleanup**: on any failure or `ERROR_ALREADY_EXISTS`/`ERROR_FILE_EXISTS` collision, mark the open `tmp_handle` for deletion via `SetFileInformationByHandle(tmp_handle, FileDispositionInfo, { DeleteFile: true })` and close `tmp_handle` (never calling pathname `MoveFileExW` or `DeleteFileW`). Return `409 Conflict` for create-only autosave; for `POST /api/attachments`, open the existing `leaf` via `NtCreateFile(RootDirectory = parent_handle, leaf, FILE_OPEN_REPARSE_POINT)` to return `200` if bytes match identically, `409` if bytes differ, or `403` if reparse point/non-regular.
   - **Injectable seam & boundary regressions**: Both `serve-fs.ts` (`DirFdOps` seam supporting macOS XNU, Linux stacked-Landlock+`openat2`, and Windows NT handle backends) and `serve_fs.rs` forbid pathname mutations after startup pinning, enabling deterministic real-filesystem tests proving: (1) ancestor pathname redirection to an outside sentinel immediately before the mutation syscall (denied `403` / sentinel untouched), (2) **outside-workspace relocation immediately before commit** — relocating `nested/` outside `root_fd` after temp write/`fsync` and immediately before the commit syscall (denied atomically in the kernel on macOS via `renameatx_np(RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH)`, on Linux in a Landlock-confined thread/subprocess via `EACCES` on `renameat2`, and on Windows via non-`FILE_SHARE_DELETE` handle pinning — preserving the outside fixture completely untouched), (3) **sibling-document-directory attachment relocation immediately before commit (still inside the workspace)** — with two document directories `docA/` and `docB/` inside one workspace, relocating `docA/artifacts` into `docB/artifacts` (still beneath `root_fd`!) after temp write/`fsync` and immediately before the attachment commit syscall (denied atomically in the kernel on macOS via `renameatx_np(root_fd, tmp, root_fd, "docA/artifacts/<file>", RENAME_EXCL | RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH)`, on Linux via the stacked inner `doc_dir_fd` Landlock layer returning `EACCES` on `renameat2`/`linkat`, and on Windows via non-`FILE_SHARE_DELETE` pinning of `docA` and `docA/artifacts` — preserving `docB/artifacts` completely untouched while ordinary attachment publication and collision checks still succeed), (4) independent static-asset root vs. workspace root isolation, and (5) consecutive and overlapping listings of the zero-segment workspace root (`dir = ""`).

### 4.2 Request authorization (Host, Origin, token, method, `--readonly`)

Every incoming HTTP request runs through `authorizeRequest(policy, expectedToken, req)` before any route handler executes, evaluated in fixed order:

1. **Host header validation (DNS rebinding defense)**:
   - When `--port 0` is supplied, `validateServeConfig` accepts `port = 0`, and immediately after the TCP socket binds, `policy.boundPort` is updated to the OS-assigned listener port (`1..=65535`) before any request reaches `authorizeRequest`.
   - Missing or malformed `Host` header -> `403 Forbidden` (`denyHost`).
   - Parsed effective port (`port ?? 80`) must equal `boundPort`.
   - On loopback bind (`127.0.0.1`, `localhost`, `::1`), `Host` hostname must be a loopback host (`127.0.0.1`, `localhost`, `::1`). Any external domain (e.g., `evil.example:4747`) is rejected with `403`.
   - On specific non-loopback bind (`<bindHost>`), `Host` hostname must match `bindHost` (case-insensitive) or loopback.
   - On wildcard bind (`0.0.0.0`, `::`), `Host` must be a valid non-empty host with matching `boundPort` (and `--token` is mandatory and never disclosed by `/api/bootstrap`).
2. **Origin header validation (CSRF defense)**:
   - When an `Origin` header is present:
     - Parse as `<scheme>://<host>[:<port>]` with no path, query, fragment, or userinfo. `"null"` origin is malformed and rejected.
     - `scheme` must be `http`, `originHost.toLowerCase()` must equal `requestHost.toLowerCase()`, and effective origin port must equal `boundPort`.
     - Any mismatch -> `403 Forbidden` (`denyOrigin`).
   - When `Origin` is absent, non-browser clients (CLI tests, `curl`) may proceed subject to the method, readonly, and token checks below.
   - The server NEVER emits `Access-Control-Allow-Origin` or `Access-Control-Allow-Credentials`.
3. **Method validation**:
   - Allowed methods per route class:
     - `publicStatic`: `GET`, `HEAD`
     - `bootstrap`: `GET`
     - `apiRead`: `GET`
     - `apiSession`: `POST`, `DELETE`
     - `apiMutate`: `PUT`, `POST`
     - `apiEvents`: `GET`
   - Any other method (including `OPTIONS` CORS preflight when same-origin/no-origin) -> `405 Method Not Allowed` (`denyMethod`). Cross-origin `OPTIONS` is already rejected at step 2 with `403`.
4. **Read-only enforcement (`--readonly`)**:
   - When `policy.readonly === true` and `route === apiMutate` -> `403 Forbidden` (`denyReadonly`, `{ "error": "Server is running in read-only mode." }`).
   - `apiRead`, `apiEvents`, `apiSession` (watch/unwatch and in-memory recent list), `bootstrap`, and `publicStatic` remain permitted so live browsing and SSE updates continue to work in read-only mode.
5. **Session token validation**:
   - `publicStatic` and `bootstrap`: no token required (on non-loopback bind, `GET /api/bootstrap` sets `token: null, tokenRequired: true` unless the request itself presents a valid `X-Nodetto-Token`).
   - `apiRead`, `apiSession`, `apiMutate`: MUST carry `X-Nodetto-Token` header equal to `expectedToken` (constant-time comparison). Query `?token=` is NOT accepted on these routes. Missing or wrong token -> `403 Forbidden` (`denyToken`).
   - `apiEvents` (`GET /api/events` SSE): accepts `X-Nodetto-Token` header OR `?token=<percentEncodedToken>` query parameter (required because browser `EventSource` cannot attach custom headers). Query parameters on both Bun and Rust servers are decoded ONCE using strict RFC 3986 percent-decoding (`decodeURIComponent` / `percent_decode_str`, never treating `+` as space). Missing or wrong token -> `403 Forbidden` (`denyToken`).

### 4.3 Security headers and payload limits

- Every response includes:
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `Cache-Control: no-store` on `/api/*` and `index.html` (`no-cache` on static assets)
- Request/response body caps:
  - Document read/write (`GET /api/file`, `GET /api/file-bytes`, `PUT /api/file`) and attachments (`GET /api/attachments`, `POST /api/attachments`): maximum `32 MiB` (`33_554_432` bytes), returning `413 Payload Too Large` when exceeded on upload.
  - JSON control payloads (`POST /api/watch`, `POST /api/recent`, `POST /api/autosave-path`): maximum `64 KiB` (`65_536` bytes), returning `413 Payload Too Large` when exceeded.

## 5. HTTP API and static SPA specification

### 5.1 Static SPA serving (`publicStatic`)

- `GET /` and `GET /index.html` serve `<assetsDir>/index.html` as `text/html; charset=utf-8`.
- `GET /<assetPath>` (and `HEAD`) resolves `<assetPath>` within `<assetsDir>` using path normalization and operation-bound descriptor-relative `openat(..., O_NOFOLLOW)` confinement from pinned `assets_fd` (section 4.1, rejecting traversal, symlinks, and non-regular files with `403`).
- MIME types mapped by lowercase extension: `.html`, `.js`, `.mjs`, `.css`, `.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.ico`, `.wasm`, `.json`, `.woff`, `.woff2`, `.ttf`, `.map` (fallback `application/octet-stream`).
- SPA fallback: if a `GET`/`HEAD` path does not start with `/api/` or `/assets/` and does not match an existing file (and has no file extension), serve `<assetsDir>/index.html`. Unknown `/api/*` paths always return `404` JSON `{ "error": "Not found" }`, never `index.html`.

### 5.2 API endpoints

All JSON error responses have shape `{ "error": "<message>" }`.

| Endpoint | Route Class | Request | Success Response | Error Cases |
| --- | --- | --- | --- | --- |
| `GET /api/bootstrap` | `bootstrap` | Optional `X-Nodetto-Token` | `200 JSON`: `{ "mode": "serve", "protocolVersion": 1, "readonly": bool, "workspaceName": string, "initialFile": string \| null, "token": string \| null, "tokenRequired": bool }` (`workspaceName` is `basename(workspaceRoot)`, never full host path) | `403` Host/Origin |
| `GET /api/files` | `apiRead` | `?dir=<relDir>` (optional, default `""`) | `200 JSON`: `{ "dir": string, "entries": [{ "name": string, "path": string, "kind": "dir" \| "file", "size"?: number, "modifiedMs"?: number }] }` sorted dirs-first then lexicographically by `name`. Skips dot-prefixed hidden entries (`.git`, `.DS_Store`, atomic `.tmp` files) and any symlink escaping workspace root. | `400` invalid dir, `403` auth/escape, `404` missing dir |
| `GET /api/file` | `apiRead` | `?path=<relPath>` | `200 text/plain; charset=utf-8` (exact file UTF-8 text) | `400` invalid path / non-UTF-8, `403` auth/escape/non-regular, `404` `{ "error": "file not found: <relPath>" }` |
| `GET /api/file-bytes` | `apiRead` | `?path=<relPath>` | `200 application/octet-stream` (raw bytes for `.nodetto`, `.zip`, `.kicad_pcb`, Gerber) | `400` invalid path, `403` auth/escape/non-regular, `404` `{ "error": "file not found: <relPath>" }` |
| `PUT /api/file` | `apiMutate` | `?path=<relPath>`, optional `X-Nodetto-Client: <clientId>`, optional `If-None-Match: *` (create-only precondition for first managed autosave), raw UTF-8 body | Operation-bound atomic write inside workspace root (or atomic create-only commit when `If-None-Match: *` is set); records self-write digest only for the requesting `clientId` subscription; `200 JSON`: `{ "ok": true, "path": "<relPath>" }` | `400` invalid path, `403` auth/readonly/escape/symlink, `409` `{ "error": "file already exists: <relPath>" }` when `If-None-Match: *` collides with an existing entry, `413` >32 MiB |
| `POST /api/autosave-path` | `apiMutate` | JSON `{ "name"?: string \| null }` | Allocates unique workspace-relative `.jsonl` path in workspace root without creating any placeholder file on disk (safe-stem numbering matching Tauri `autosave_path`: `<stem>.jsonl`, `<stem>-2.jsonl`, ..., or `Untitled-<nanos>-<counter>.jsonl`); `200 JSON`: `{ "path": "<relPath>" }` | `400` bad JSON, `403` auth/readonly, `413` >64 KiB |
| `GET /api/attachments` | `apiRead` | `?documentPath=<relPath>&relative=<attRel>` | `200 application/octet-stream` (operation-bound `O_NOFOLLOW` confinement inside BOTH verified `dirname(documentPath)` and workspace root; max 32 MiB) | `400` invalid path, `403` auth/escape/sibling-dir-escape, `404` missing |
| `POST /api/attachments` | `apiMutate` | `?documentPath=<relPath>&extension=<ext>`, raw binary body | Operation-bound content-addressed atomic create-only store at `<docDir>/artifacts/<sha256>.<ext>` confined inside BOTH verified `docDir` and workspace root (extensions: `png, jpeg, jpg, webp, gif, html, css, woff, woff2, ttf`; `1..=32 MiB`; dangling-symlink and differing-content collision protection); `200 JSON`: `{ "path": "artifacts/<sha256>.<ext>" }` | `400` invalid path/ext/empty, `403` auth/readonly/escape/symlink, `409` hash collision with different bytes, `413` >32 MiB |
| `GET /api/recent` | `apiRead` | — | `200 JSON`: `{ "entries": [{ "path": string, "openedAtMs": number }] }` (in-memory session store, seeded with `initialFile` if set, capped at `10`) | `403` auth |
| `POST /api/recent` | `apiSession` | JSON `{ "path": string }` | Validates workspace-relative `path`, prepends/deduplicates capped at `10`; `200 JSON`: `{ "entries": [...] }` | `400` invalid path/JSON, `403` auth |
| `DELETE /api/recent` | `apiSession` | `?path=<relPath>` | Removes `path` from in-memory recent list; `200 JSON`: `{ "entries": [...] }` | `400` invalid path, `403` auth |
| `POST /api/watch` | `apiSession` | Optional `X-Nodetto-Client: <clientId>`, JSON `{ "path": string }` | Starts or replaces the workspace file watch owned by `clientId` (default `"default"` if header omitted) on normalized `path` without affecting any other client's watch; `200 JSON`: `{ "ok": true, "path": "<relPath>" }` | `400` invalid path/JSON/clientId, `403` auth/escape |
| `DELETE /api/watch` | `apiSession` | Optional `X-Nodetto-Client: <clientId>` | Clears only `clientId`'s watch (releasing unused OS directory watchers); `200 JSON`: `{ "ok": true }` | `400` invalid clientId, `403` auth |
| `GET /api/events` | `apiEvents` | `X-Nodetto-Token` or `?token=<percentEncodedToken>`, optional `X-Nodetto-Client` or `?client=<percentEncodedClientId>` | `200 text/event-stream; charset=utf-8` bound to `clientId`. Immediately flushes `event: ready\ndata: {}\n\n`. Emits `event: file-changed\ndata: {"path":"<relPath>"}\n\n` when `clientId`'s per-subscription `WatchState` emits. Sends `: keepalive\n\n` every 20 seconds. | `400` invalid clientId, `403` auth |

Note on `MISSING_FILE_MESSAGE`: `GET /api/file` and `GET /api/file-bytes` return `404` with `{ "error": "file not found: <relPath>" }` so `apps/desktop/src/file/session-paths.ts` (`isMissingFile`) recognizes missing files identically to Tauri desktop.

Note on autosave exclusive creation (`If-None-Match: *`): `POST /api/autosave-path` never creates an empty placeholder file. Create-only intent is carried per write operation (NOT inferred from a path-keyed set in the backend): `FileBackend.writeDocument(path, contents, options?: { readonly createOnly?: boolean })` receives `{ createOnly: true }` ONLY from `DocumentSession.performAutomaticSave()` / `performWrite()` when writing a first managed autosave to a newly allocated path while `this.current.filePath === null`. If an explicit Save As adopts or establishes a file before or while that write is queued, `performWrite()` clears `createOnly` when switching to the established path; cancelled or abandoned allocations never affect explicit Save As, even when targeting the exact same pathname. When `options?.createOnly === true`, `serve-backend.ts` sends `If-None-Match: *` on `PUT /api/file`, and the server commits atomically with kernel-enforced no-replace semantics (`renameatx_np` with `RENAME_EXCL | RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH` on macOS, Landlock + `renameat2` with `RENAME_NOREPLACE` on Linux, and `FileRenameInfo` with `ReplaceIfExists = false` on Windows). On `409 Conflict`, the competing file is preserved untouched and `DocumentSession` keeps `filePath === null` and `dirty === true` for recovery. Explicit Save As and subsequent saves omit `options` (and `If-None-Match: *`) and replace atomically; `createTauriBackend()` ignores the optional third parameter, leaving Tauri desktop behavior unchanged.

## 6. File watching, reconnect recovery, and per-client self-write suppression

1. **Per-client subscription ownership (`clientId`)**:
   - Each browser `serve-backend.ts` instance generates a unique `clientId` (printable ASCII token characters, `1..=64` bytes, e.g., UUID/hex) and sends it via `X-Nodetto-Client` on `PUT /api/file`, `POST /api/watch`, and `DELETE /api/watch`, and via `&client=<encodeURIComponent(clientId)>` on `GET /api/events` (non-browser callers omitting `clientId` use the `"default"` subscription bucket).
   - The server maintains a map `subscriptions: Map<ClientId, { watchState: WatchState, streams: Set<SseSink> }>` where each subscription owns its own `Nodetto.Serve.WatchState` (`watched` + `lastSelfWrite`).
   - Calling `POST /api/watch` or `DELETE /api/watch` for `clientId` updates ONLY that subscription via `watchSet` / `watchClear`; another tab's watch is never overwritten or cleared.
   - When an SSE stream disconnects (after having attached to a subscription) and no streams remain for that `clientId`, or when `DELETE /api/watch` clears an idle subscription, the server clears `watchState.watched` (`watchClear`) and drops any OS parent-directory watcher whose reference count reaches zero so closing a tab never leaks OS watchers.
2. **SSE reconnect watch restoration, gap reconciliation, and stale-watch safety**:
   - `serve-backend.ts` owns the tab's desired watch state (`activeWatchPath: string | null`) and a monotonic `watchGeneration: number` incremented on every `watch(path)` and `unwatch()` call, serializing all `POST /api/watch`, `DELETE /api/watch`, and reconnect-restore calls through one FIFO promise queue.
   - On initial `EventSource` `event: ready`, `serve-backend.ts` marks `hasConnectedOnce = true`.
   - On any subsequent `event: ready` (fired automatically whenever `EventSource` reconnects after a transient drop):
     1. Snapshot `(path = activeWatchPath, gen = watchGeneration)`. If `path === null`, do nothing.
     2. Enqueue a reconnect restoration step in the serialized watch queue: before sending `POST /api/watch` (`X-Nodetto-Client: <clientId>`, `{ path }`), verify `gen === watchGeneration && activeWatchPath === path` (skipping completely if the tab closed or switched documents in the meantime so a delayed reconnect can NEVER restore a closed or replaced path).
     3. Once `POST /api/watch` succeeds AND `gen === watchGeneration && activeWatchPath === path` still holds, emit a synthetic `path` invalidation to the tab's `onFileChanged` listeners to reconcile any edits that landed during the disconnect gap (`DocumentSession.handleFileChanged` reads disk bytes, stays a silent no-op if unchanged, or applies live diff/merge/conflict if changed during the gap). Because `POST /api/watch` completes before the reconciliation read, edits arriving after reconnect are guaranteed to be observed by the restored watcher without affecting other tabs.
3. **Ref-counted parent-directory watching**: Both Bun CLI (`node:fs` `watch(parentDir, { persistent: false })`) and native Rust `nodetto-cli` (`notify::recommended_watcher` with `RecursiveMode::NonRecursive`) maintain ref-counted OS watchers keyed by canonical parent directory (matching `apps/desktop/src-tauri/src/watch.rs`) so atomic rename saves never break active watches and multiple tabs watching files in different directories coexist cleanly.
4. **Event matching & coalescing**: Match events by target file basename within the watched parent directory (ignoring sibling files and atomic `.tmp` files), coalescing bursts per watched path over `COALESCE_WINDOW_MS = 100`.
5. **Per-subscription digest-aware self-write suppression**:
   - On every successful `PUT /api/file`, compute the SHA-256 hex digest of the written UTF-8 bytes and call `recordSelfWrite(state, pathSegments, digest, nowMs)` (`SELF_WRITE_WINDOW_MS = 500`) ONLY on the writing `clientId`'s `WatchState` (never on other clients' subscriptions!).
   - When a coalesced filesystem event fires for a watched path, read the file's current bytes through the operation-bound descriptor-relative reader (section 4.1, never following symlinks) to compute its SHA-256 hex digest (using empty string if missing/unreadable so deletion still notifies), and evaluate the pure Lean-modeled `onFsEvent(state, eventPathSegments, currentDigest, nowMs)` **independently for each subscription**:
     - If that subscription's `watched` is `none` or differs from `eventPath`: do not emit to that subscription.
     - If that subscription's `lastSelfWrite` matches `(eventPath, currentDigest)` and `nowMs <= expiresAtMs`: suppress for that writer subscription only.
     - Otherwise: clear that subscription's `lastSelfWrite` and deliver `event: file-changed` with `{"path":"<relPath>"}` to that subscription's SSE stream.
   - Consequence: if Tab A and Tab B both view `a.jsonl` and Tab B saves, Tab B suppresses its own echo while Tab A receives `file-changed` immediately; if an external CLI edits `a.jsonl` with a different digest right after Tab B's save, both Tab A and Tab B receive `file-changed`.
6. **Bun idle timeout**: `Bun.serve` is configured with `idleTimeout: 0` so long-lived SSE streams are never closed by Bun's default 10-second idle timeout.

## 7. Browser frontend integration (`apps/desktop`)

### 7.1 Tauri preservation and automatic serve-mode detection

- `apps/desktop/src/main.tsx`:
  - When `isTauri()` is `true`, startup remains 100% synchronous and identical to before (`createTauriBackend()`, `createTauriExportBackend()`, `createTauriLaunchBackend()`, `createCliInstaller()`, `installCloseGuard(session)`).
  - When `isTauri()` is `false`, startup runs `detectServeMode()`:
    1. Extracts any `#token=<percentEncodedToken>` parameter from `window.location.hash` by stripping leading `#`, splitting on `&`, locating the `token=` pair, and applying `decodeURIComponent` ONCE (never `URLSearchParams`, which would corrupt `+` into space). Removes the fragment from the address bar via `window.history.replaceState` before issuing API calls.
    2. Issues `fetch("/api/bootstrap", { headers })` (sending `X-Nodetto-Token` if extracted from hash).
    3. If HTTP 200 and payload satisfies `{ mode: "serve", protocolVersion: 1 }`:
       - Resolves effective token (`hashToken ?? bootstrap.token`). If `bootstrap.tokenRequired && !effectiveToken`, prompts the user once via a minimal token input dialog (or falls back gracefully if cancelled).
       - Creates `createServeFileBackend(...)` and `createServeLaunchBackend(bootstrap.initialFile, window.location.search)` (optional `?file=<relPath>&page=<id>&pageNumber=<n>` deep-link support).
       - Uses `createUnavailableExportBackend()` so exports use browser downloads.
       - Mounts `<App>` with `filesAvailable={true}`, `readonlyMode={bootstrap.readonly}`, `launchBackend={serveLaunch}`, and the workspace file-picker dialog host.
    4. If `/api/bootstrap` fails or is not serve mode (e.g., `vite dev` or static preview): falls back to `createUnavailableBackend()` and `createUnavailableLaunchBackend()`, preserving exact existing behavior.

### 7.2 Serve `FileBackend` and `LaunchBackend`

- `apps/desktop/src/file/backend.ts` & `apps/desktop/src/file/session.ts` (minimal additive write-intent hook):
  - `FileBackend.writeDocument(path: string, contents: string, options?: WriteDocumentOptions): Promise<void>` where `WriteDocumentOptions = { readonly createOnly?: boolean }`.
  - `DocumentSession.performAutomaticSave()` / `performWrite()` passes `{ createOnly: true }` ONLY when committing a first managed autosave while `this.current.filePath === null`; if an explicit Save As establishes `filePath` before or while the write is queued, `performWrite()` drops `createOnly` and calls `writeDocument(path, text)` with two arguments. Explicit `save()` / `saveAs()` never pass `createOnly`. `createTauriBackend()` ignores `options`, leaving Tauri desktop behavior and all existing tests unchanged.
- `apps/desktop/src/file/serve-backend.ts`:
  - `createServeFileBackend(options)` implements `FileBackend`:
    - `available: true`
    - `pickOpenPath()` / `pickSavePath(defaultName?)` -> opens `WorkspaceFileDialog` via an injected picker controller returning `Promise<string | null>`
    - `autosavePath` -> `POST /api/autosave-path` when `!readonly` (stateless on client — never marks pathnames as create-only); omitted (`undefined`) when `readonly === true` so `DocumentSession.canAutosave()` stays `false` on untitled docs
    - `readDocument` -> `GET /api/file`; on HTTP 404 rejects with `Error("file not found: ...")`
    - `readDocumentBytes` -> `GET /api/file-bytes`; on HTTP 404 rejects with `Error("file not found: ...")`
    - `writeDocument(path, contents, options?)` -> `PUT /api/file` with `X-Nodetto-Client: <clientId>`, sending `If-None-Match: *` ONLY when `options?.createOnly === true`; rejects immediately when `readonly === true`
    - `readAttachment` -> `GET /api/attachments`
    - `storeAttachment` -> `POST /api/attachments` (rejects immediately when `readonly === true`)
    - `listRecent` / `addRecent` / `removeRecent` -> `GET` / `POST` / `DELETE /api/recent`
    - `watch(path)` / `unwatch()` -> updates `activeWatchPath` and increments `watchGeneration`, then serializes `POST /api/watch` / `DELETE /api/watch` (`X-Nodetto-Client: <clientId>`) through a single FIFO watch queue
    - `onFileChanged(listener)` -> reference-counted `EventSource("/api/events?token=" + encodeURIComponent(token) + "&client=" + encodeURIComponent(clientId))` that opens on first subscriber, dispatches parsed `file-changed` `{ path }` events to listeners, restores `activeWatchPath` and triggers gap reconciliation on subsequent `event: ready` reconnects (guarded by `watchGeneration` so closed or replaced paths are never restored), and closes when the last subscriber unsubscribes.
  - `createServeLaunchBackend(initialFile, search)` implements `LaunchBackend`:
    - Queues `initialFile` (or URL `?file=` override) once; `takeRequests()` drains it; `onOpenRequested` returns a no-op unsubscribe. Existing `watchOpenRequests` in `App.tsx` automatically opens the initial file on startup.

### 7.3 Workspace file-picker modal and read-only UX

- `apps/desktop/src/shell/WorkspaceFileDialog.tsx` (with colocated CSS in `apps/desktop/src/shell/WorkspaceFileDialog.css` or `apps/desktop/src/style.css`):
  - Uses native `<dialog>` with `showModal()`, `stopPropagation()` on `keydown`/`keyup` (preventing canvas shortcuts while typing), Escape/Cancel returning `null`, and focus restoration on close (following `TemplateDialog.tsx`).
  - Fetches `GET /api/files?dir=<dir>` to display workspace folders and files with breadcrumb/parent navigation strictly confined to workspace root (never above `""`).
  - Supports instant filename filter input, keyboard selection, and double-click/Enter open.
  - In `"save"` mode: pre-fills filename from `defaultName` (appending `.jsonl` if no extension is entered), validates against illegal characters (`/`, `\`, `..`, control chars), warns when overwriting an existing file in the current directory, and returns the normalized workspace-relative path.
- Read-only UX (`readonlyMode?: boolean` on `App`, `FileActions`, `DocumentStatus`):
  - Defaults to `false` (unused in Tauri).
  - When `true`: sets `DocumentSession` save mode to `"manual"` (no autosave writes), disables Save and Save As buttons (and Cmd/Ctrl+S), and displays a `Read-only` status chip in `DocumentStatus`. Open, Reload, Recent, Export (browser download), and live SSE external-change updates remain active.

## 8. Bun CLI and native Rust implementation layout

### 8.1 Bun CLI (`apps/cli/src`)
- `apps/cli/src/serve-policy.ts`: Pure policy functions mirroring `Nodetto.Serve` (`normalizeRelPath`, `resolveInWorkspace`, `normalizeAttachmentPath`, `resolveAttachmentInWorkspace`, `isWithinRoot`, `isStrictDescendant`, `isLoopbackHost`, `isWildcardHost`, `isValidToken`, `parseHostPort`, `parseOrigin`, `validateServeConfig`, `authorizeRequest`, `watchSet`, `watchClear`, `recordSelfWrite`, `onFsEvent`).
- `apps/cli/src/serve-args.ts`: Argument parser, path resolution, asset directory discovery, and browser launcher helper.
- `apps/cli/src/serve-fs.ts`: Kernel-enforced operation-bound workspace-confined filesystem operations via built-in `bun:ffi` (`DirFdOps` seam: macOS XNU `openat`/`renameatx_np`/`unlinkat` with `*_NOFOLLOW_ANY | *_RESOLVE_BENEATH` and `RENAME_EXCL`; Linux outer Landlock VFS ruleset + `openat2(RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)` + `renameat2(0 | RENAME_NOREPLACE)` + single-use in-memory `Blob` `Worker` with pre-resolved `CFunction` pointers stacking `root_fd` ∩ `doc_dir_fd` Landlock layers for attachment publication; Windows non-`FILE_SHARE_DELETE` handles + `NtCreateFile`/`SetFileInformationByHandle(FileRenameInfo, FileDispositionInfo)`/`NtQueryDirectoryFile`/`GetFinalPathNameByHandleW`), dangling-symlink, relocated-directory, and sibling-document-directory escape rejection, atomic replacement and create-only writes, content-addressed attachments, autosave path allocation, in-memory recent files store, independent-offset directory listing, and static asset resolver.
- `apps/cli/src/serve-watch.ts`: Ref-counted parent-directory watchers with 100ms coalescing, per-client `WatchState` map, operation-bound confined watch digest reader, per-subscription SHA-256 digest-aware self-write suppression, and per-client SSE fan-out with disconnect cleanup.
- `apps/cli/src/serve-server.ts`: `Bun.serve` HTTP/SSE server (`idleTimeout: 0`), startup root pinning -> `--open` launch -> Linux Landlock activation, route dispatch, security headers, startup stdout banner, and `SIGINT`/`SIGTERM` shutdown.
- `apps/cli/src/main.ts`, `apps/cli/src/commands.ts`, `apps/cli/src/help.ts`: Startup `serve` dispatch, help text, and MCP refusal guard.

### 8.2 Native Rust `nodetto-cli` (`apps/cli/native`)
- `apps/cli/native/Cargo.toml` and `Cargo.lock`:
  - **Transitive lockfile closure**: `tokio`'s `"signal"` feature activates `signal-hook-registry` on Unix, which is NOT present in `Cargo.lock`. Therefore `apps/cli/native/Cargo.toml` MUST NOT enable `tokio/signal`. Instead it uses ONLY packages and transitive features already present in `Cargo.lock`:
    - `tokio` (add already-resolved features `"net"`, `"sync"`, `"time"` to existing `"macros"`, `"rt-multi-thread"`, `"io-std"`)
    - `hyper = { version = "1", features = ["http1", "server"] }`
    - `hyper-util = { version = "0.1", features = ["tokio"] }`
    - `http = "1"`
    - `http-body-util = "0.1"`
    - `bytes = "1"`
    - `notify = "8"`
    - `sha2 = "0.10"`
    - `percent-encoding = "2"`
    - `[target.'cfg(unix)'.dependencies]`: `libc = "0.2"` (used for macOS `openat`/`renameatx_np`/`unlinkat` with `*_NOFOLLOW_ANY | *_RESOLVE_BENEATH`, Linux Landlock + `openat2`/`renameat2`/`mkdirat`/`unlinkat` via `libc::syscall`, AND async-signal-safe `sigaction` self-pipe `SIGINT`/`SIGTERM` shutdown)
    - `[target.'cfg(windows)'.dependencies]`: `windows-sys = { version = "0.61", features = ["Win32_Foundation", "Win32_Storage_FileSystem", "Win32_System_Console", "Win32_System_IO", "Wdk_Foundation", "Wdk_Storage_FileSystem"] }` (already in `Cargo.lock` with `windows-link`, for `NtCreateFile` / `SetFileInformationByHandle` / `GetFinalPathNameByHandleW` handle-relative confinement AND `SetConsoleCtrlHandler`)
    - (existing: `nodetto-native`, `rand`, `serde`, `serde_json`)
  - Adding these direct edges to `apps/cli/native/Cargo.toml` amends the `[[package]] name = "nodetto-cli"` dependency list in `Cargo.lock` without adding any new registry packages or modifying unrelated package versions. The implementation plan that edits `apps/cli/native/Cargo.toml` MUST also own `Cargo.lock` in its `writePaths`, any subsequent plan touching either file must chain via `dependsOn`, and its gate MUST run `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo build --locked --release -p nodetto-cli` to verify locked-build closure (preserving `apps/cli/scripts/build-sidecar.ts`'s `cargo build --locked`).
- `apps/cli/native/src/serve_policy.rs`: Pure policy functions mirroring `Nodetto.Serve` + Rust conformance test reading `../../../formal/vectors/serve.json`.
- `apps/cli/native/src/serve_fs.rs`: Kernel-enforced operation-bound workspace-confined FS (macOS XNU `openat`/`renameatx_np`/`unlinkat` with `*_NOFOLLOW_ANY | *_RESOLVE_BENEATH` and `RENAME_EXCL`; Linux outer Landlock VFS ruleset + `openat2(RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)` + `renameat2(0 | RENAME_NOREPLACE)` + single-use `std::thread::spawn` stacking `root_fd` ∩ `doc_dir_fd` Landlock layers for attachment publication; Windows non-`FILE_SHARE_DELETE` handles + `NtCreateFile`/`SetFileInformationByHandle(FileRenameInfo, FileDispositionInfo)`/`NtQueryDirectoryFile`/`GetFinalPathNameByHandleW`), dangling-symlink, relocated-directory, and sibling-document-directory escape rejection, atomic replacement and create-only writes (never calling `nodetto_native::fs::write_atomic` or `nodetto_native::attachments::read`), content-addressed attachments, autosave path allocation, recent list, independent-offset directory listing, and static asset serving.
- `apps/cli/native/src/serve_watch.rs`: Ref-counted `notify` parent-dir watchers, per-client `WatchState` map, 100ms coalescer, operation-bound confined watch digest reader, SHA-256 digest-aware self-write suppression scoped to the writing `clientId`, and per-subscription SSE channels.
- `apps/cli/native/src/serve.rs`: CLI argument parsing, asset directory discovery, startup root pinning -> `--open` launch -> Linux Landlock activation (before spawning `notify` watcher threads on `current_thread` Tokio), `hyper` HTTP/1.1 + SSE server, async-signal-safe `SIGINT`/`SIGTERM` graceful shutdown (Unix self-pipe via `libc`, Windows `SetConsoleCtrlHandler`), and shell-free `--open` launcher (`rundll32.exe url.dll,FileProtocolHandler` on Windows).
- `apps/cli/native/src/main.rs`: Support `--cwd <dir> serve ...` and dispatch `serve` (when not `--help`/`-h`) to `serve::run(args).await`.

## 9. Formal verification (`Nodetto.Serve`)

The full Lean 4 model signatures, bridging assumptions (`B9`), 23 required theorems (0 open statements), vector schema (`formal/vectors/serve.json`), and audit wiring are specified in `design-docs/specs/design-formal-verification.md` (sections 3, 4, 6.10, and 7).

Summary of formally proved properties:
1. **Path confinement & normalization** (6 theorems): no traversal segments (`""`, `"."`, `".."`), non-empty file paths, workspace prefix confinement, strict file descendant containment, attachment containment inside both document directory and workspace root, and exact equivalence between `isWithinRoot` and list prefix (`<+:`).
2. **CLI bind & security policy** (4 theorems): non-loopback binds always require a token, non-loopback binds never disclose the token in `/api/bootstrap`, accepted ports are within `0..=65535`, and invalid tokens are always rejected.
3. **HTTP request authorization** (6 theorems): missing `Host` is rejected, loopback binds require loopback `Host` and matching port, cross-origin and non-`http` `Origin` headers are rejected, `--readonly` blocks every `apiMutate` request, standard API routes require `X-Nodetto-Token` header, and SSE `/api/events` requires header or query token.
4. **Watch & self-write suppression** (7 theorems): unwatched state never emits, events for other paths never emit, matching self-write within window is suppressed, external edits with different digest emit even within window, expired self-write emits, replacing the watch ignores old-path events, and `watchClear` stops all events.

## 10. Resolved design decisions

No user-QA gates are required; every open question is resolved with a secure, deterministic default:

| Decision | Choice | Rationale |
| --- | --- | --- |
| Default port | `4747` (`--port 0` for ephemeral OS port) | Stable origin preserves browser `localStorage` preferences across runs while `--port 0` supports parallel tests and avoids collisions. |
| Default browser launch | `--no-open` default; `--open` opt-in | Deterministic in headless terminals, SSH, CI, and automated tests; explicit `--open` launches browser without shell interpolation. |
| Non-loopback bind | Requires `--token`; `/api/bootstrap` sets `token: null, tokenRequired: true`; prints `#token=` URL | Prevents unauthenticated LAN exposure while avoiding token leakage in HTTP `Referer` or logs. |
| Loopback bootstrap token | Returned in `GET /api/bootstrap` (protected by `Host` + `Origin` + no CORS) | Zero-friction `http://127.0.0.1:4747/` browser startup while blocking DNS rebinding and cross-origin CSRF. |
| Asset discovery when `--assets-dir` omitted | `--assets-dir` -> `NODETTO_SERVE_ASSETS_DIR` -> install dirs (`../share/nodetto/web`, `../Resources/web`, `./web`) -> repo `apps/desktop/dist` | Works identically in development checkouts, Homebrew/package installs, macOS `.app` bundles, and custom deployments without silent fallback on explicit flags. |
| Recent files storage | In-memory per serve session (seeded with `initialFile`, limit `10`) | Keeps workspace-relative paths separate from Tauri desktop's absolute-path `recent-files.json` store and avoids mutating workspace files. |
| `--readonly` scope | Blocks `apiMutate` (`PUT /api/file`, `POST /api/attachments`, `POST /api/autosave-path`); permits `apiRead`, `apiEvents`, `apiSession` | Guarantees zero filesystem writes while keeping workspace browsing, recent list, and live SSE reloads functional. |
| Rust HTTP, watch & signal stack | `hyper` 1 + `hyper-util` + `http-body-util` + `notify` 8 + `sha2` + `percent-encoding` + `tokio` (`net`/`sync`/`time`, no `signal`) + `libc` self-pipe (Unix) / `windows-sys` (Windows) | Avoids `signal-hook-registry` (absent from `Cargo.lock`); adds zero new external packages while amending `nodetto-cli` edges in `Cargo.lock` in the owning plan, verified by `cargo build --locked --release -p nodetto-cli`. |
| Autosave create-only precondition | Per-operation `writeDocument(path, contents, { createOnly: true })` from `DocumentSession` -> `If-None-Match: *` -> atomic kernel create-only rename (`RENAME_EXCL` on macOS, `RENAME_NOREPLACE` on Linux, `FileRenameInfo(ReplaceIfExists=false)` on Windows), `409 Conflict` on collision | Carries exclusive-create intent on the first managed write only; abandoned allocations or queued writes overtaken by Save As never turn confirmed replacements into `409`. |
| Watch ownership & SSE reconnect | Per-tab `clientId` (`X-Nodetto-Client` / `?client=`) with ref-counted OS watchers, disconnect cleanup on server, and `watchGeneration`-guarded watch restore + gap reconciliation on `EventSource` reconnect `ready` | Prevents multi-tab clobbering, avoids leaked watchers on tab close, restores live notifications after transient SSE drops, reconciles gap edits, and never restores closed/replaced paths. |
| Kernel-enforced Bun & Rust FS confinement | Route-selected roots (`assets_fd` for `publicStatic`, `root_fd` for workspace/attachments) + kernel confinement through commit on every OS: macOS `openat`/`renameatx_np`/`unlinkat` (`*_NOFOLLOW_ANY \| *_RESOLVE_BENEATH`, `RENAME_EXCL`), Linux outer Landlock VFS (`root_fd` + read-only `assets_fd`) + `openat2(RESOLVE_BENEATH \| RESOLVE_NO_SYMLINKS)` + `renameat2(0 \| RENAME_NOREPLACE)` + single-use thread/worker stacking `root_fd` ∩ `doc_dir_fd` Landlock layers for attachment commits, Windows non-`FILE_SHARE_DELETE` handles + `NtCreateFile` + `FileRenameInfo`/`FileDispositionInfo`, plus fresh independent listing handles in BOTH Rust and Bun | Full macOS/Linux/Windows parity with zero external packages and zero post-check commit race window; prevents pathname redirection, isolates asset and workspace roots, and blocks both outside-workspace and sibling-document-directory relocated writes inside the kernel VFS lock through commit. |
| Token URL & launcher encoding | Symmetric RFC 3986 percent-encoding (`encodeURIComponent` / `percent-encoding`) and single percent-decode (no `+`-as-space); Windows uses `rundll32.exe url.dll,FileProtocolHandler <url>` (`shell: false`) | Ensures punctuation-bearing valid tokens (e.g. `local+demo%20`) round-trip byte-for-byte through startup fragments, headers, and SSE queries with zero shell command interpretation. |
| Path length unit | `1024` UTF-8 bytes across Lean (`utf8ByteLen`), TypeScript (`TextEncoder`/`Buffer.byteLength`), and Rust (`str::len`) | Eliminates Unicode length drift between UTF-16, scalar counts, and Rust UTF-8 byte checks (`crates/native/src/attachments.rs`). |
| MCP interaction | `serve` in `COMMAND_HELP`; `runCli` refuses `serve` with exit 2; `main.ts` and `main.rs` intercept `serve` at startup | Preserves existing `mcp.test.ts` and `mcp-stdio.test.ts` tool-discovery assertions while preventing MCP stdio hangs. |
| Missing initial `[path]` | Fail fast with exit code `2` | Matches `nodetto-cli open` semantics and avoids ambiguous workspace root inference. |

## 11. Verification and documentation

### Verification plan
1. **Lean 4 formal verification**: `cd formal && mise exec -- lake build Nodetto.Serve`, `formal/scripts/audit --module Serve --vectors`, full `mise run prove` (0 open statements in `Nodetto.Serve`, pre-existing `Nmesh`/`Overlap` open rows preserved, only standard axioms, deterministic `formal/vectors/serve.json`).
2. **Conformance tests**:
   - TypeScript: `bun test apps/cli/src/serve-policy.formal.test.ts` verifying `apps/cli/src/serve-policy.ts` against every case in `formal/vectors/serve.json`.
   - Rust: `CARGO_TERM_QUIET=true cargo test -p nodetto-cli serve_policy` verifying `apps/cli/native/src/serve_policy.rs` against every case in `formal/vectors/serve.json`.
3. **Unit and frontend tests**:
   - `bun test apps/cli/src/serve-args.test.ts apps/cli/src/serve-fs.test.ts apps/cli/src/serve-watch.test.ts` — MUST include deterministic real-filesystem regressions for: (a) stale-ancestor redirection (swapping `nested/` to a symlink targeting an outside sentinel AFTER all preceding checks and immediately before the commit syscall via the `DirFdOps` seam, leaving the outside sentinel unread and unchanged), (b) **outside-workspace relocation immediately before commit** (relocating `nested/` outside `root_fd` after temp write/`fsync` and immediately before the commit syscall, proving kernel-enforced rejection with `403` and preserving the relocated outside fixture untouched: directly on macOS via `renameatx_np(RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH)`, in a Landlock-confined thread/subprocess on Linux via `EACCES` on `renameat2`, and on Windows via non-`FILE_SHARE_DELETE` handle pinning), (c) **sibling-document-directory attachment relocation immediately before commit (distinct from outside-workspace relocation)** — with two document directories `docA/` and `docB/` inside one workspace, relocating `docA/artifacts` into `docB/artifacts` (still inside `root_fd`!) after temp write/`fsync` and immediately before the attachment commit syscall, proving kernel-enforced rejection with `403` and preserving existing files in `docB/artifacts` untouched (via `renameatx_np(root_fd, ...)` on macOS, via the stacked inner `doc_dir_fd` Landlock layer returning `EACCES` on Linux, and via non-`FILE_SHARE_DELETE` handle pinning on Windows), while ordinary attachment publication and identical-byte `200` / differing-byte `409` collisions still succeed, (d) **independent asset-root vs. workspace-root reads** (serving from a sibling `assets_fd` outside `root_fd` succeeds while cross-root traversal fails `403`), (e) **consecutive and overlapping root directory listings** (`dir = ""`, zero-segment pinned `root_fd`) returning identical sorted entries (catching any `dup(fd)` shared-offset bug), (f) a dangling leaf symlink rejected with `403`, (g) an attachment symlink resolving into a sibling document directory inside the workspace rejected with `403`, (h) punctuation-bearing tokens (e.g. `local+demo%20&a=b`) round-tripping cleanly through startup URL serialization, and (i) Windows launcher argument array using `rundll32.exe` with literal URL and `shell: false`.
   - `CARGO_TERM_QUIET=true cargo test -p nodetto-cli serve` — MUST include Rust regressions for kernel-enforced operation-bound confinement: swapped ancestor redirection, outside-workspace relocation immediately before commit preserving the outside fixture, **distinct sibling-document-directory attachment relocation inside the same workspace immediately before commit** (proving stacked `root_fd` ∩ `doc_dir_fd` Landlock denial on Linux, `renameatx_np` denial on macOS, and non-`FILE_SHARE_DELETE` pinning on Windows while preserving files in the sibling directory and allowing ordinary attachment publication + collision handling), sibling asset-root vs. workspace-root reads, dangling leaf symlink, sibling document-directory attachment symlink escape, consecutive and overlapping root directory listings (`dir = ""`), create-only `If-None-Match: *` collision preserving existing bytes, punctuation-bearing token URL/query round-trip, and per-client watch ownership.
   - `bun test apps/desktop/src/file/serve-backend.test.ts apps/desktop/src/file/session.test.ts apps/desktop/src/file/backend.test.ts apps/desktop/src/file/launch.test.ts apps/desktop/src/shell/WorkspaceFileDialog.test.ts` — MUST verify: (a) `#token=` fragment decode + scrubbing with `local+demo%20&a=b` and SSE URL encoding, (b) first managed autosave passing `{ createOnly: true }` -> `If-None-Match: *` and `409` recovery leaving document dirty with `filePath === null`, (c) an abandoned autosave allocation (e.g., switching save mode while allocation is pending) followed by confirmed Save As to that exact pathname omitting `If-None-Match: *` and succeeding, plus queued first autosave overtaken by Save As dropping `createOnly`, (d) `X-Nodetto-Client` propagation, and (e) `EventSource` reconnect `ready` restoring `POST /api/watch` and triggering gap reconciliation while a closed or switched tab (`unwatch()` / `watch(other)`) never restores the stale path.
4. **Live HTTP E2E and Bun/Rust CLI parity tests**:
   - **Unix (macOS / Linux)**:
     - Build native binary with locked lockfile verification: `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo build --locked --release -p nodetto-cli`
     - Run `NODETTO_CLI_TEST_BINARY=$(pwd)/target/serve-cli/release/nodetto-cli bun test apps/cli/src/serve-e2e.test.ts` with `--assets-dir` placed in a **sibling directory outside the workspace root**, covering both Bun CLI and native Rust `nodetto-cli serve`: SPA HTML and JS/CSS asset serving from the separate sibling `--assets-dir` (while rejecting attempts to read `--assets-dir` via workspace `/api/file` or escape `--assets-dir` into the workspace via `GET`), `.jsonl` read/write/list (including consecutive/overlapping root listings), binary read, attachment store/read (and sibling document-directory escape rejection), path traversal and symlink-escape rejection, Host/Origin/missing-token mutation rejection, punctuation-bearing `--token local+demo%20` across bootstrap/header/SSE, `--readonly` enforcement, autosave `If-None-Match: *` collision leaving competing file bytes intact (plus clean create and subsequent replacement save without `If-None-Match`), two-tab independent watches (`a.jsonl` + `b.jsonl`, closing one tab, and two tabs on `a.jsonl` where Tab B's save suppresses B's echo while notifying A and a different-digest external edit notifies both), live SSE reconnect test (disconnecting only Tab A's SSE stream, editing `a.jsonl` during the disconnect gap, reconnecting + restoring watch + verifying gap reconciliation sees the gap edit, then performing another edit AFTER reconnect and asserting Tab A receives `file-changed` while Tab B is unaffected), and clean `SIGINT`/`SIGTERM` shutdown on Unix.
   - **Windows target-host parity check** (run on a Windows host in a Bash-compatible shell from repository root):
     - `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo build --locked --release -p nodetto-cli`
     - `NODETTO_CLI_TEST_BINARY="$(pwd)/target/serve-cli/release/nodetto-cli.exe" bun test apps/cli/src/serve-e2e.test.ts` (verifying both Bun CLI and native `nodetto-cli.exe` start securely on Windows, serve a sibling `--assets-dir`, publish create-only autosaves via `FileRenameInfo(ReplaceIfExists=false)` to a free destination, preserve existing bytes on collision with `FileDispositionInfo` temp cleanup, and store/read round-trip new attachments).
5. **Final integration gates**:
   - `mise run prove`
   - `bun run typecheck`
   - `bun run lint`
   - `mise run verify`
   - `mise run test-cli`

### Documentation deliverables
- `docs/serve-mode.md`: CLI flags, browser workflow, workspace file picker, live reload with `nodetto-cli` / AI agents, security model (loopback default, `--host` + `--token`, `--readonly`, workspace confinement), and asset discovery.
- `docs/formal.md`: Add all 23 `Nodetto.Serve` theorems (all `proved`), `B9` trust assumption, and `what is not proved` notes (retaining the 3 baseline `Nmesh`/`Overlap` open statements unchanged).
- `README.md`: Document `nodetto-cli serve` in the Features/Command line section and link to `docs/serve-mode.md`.
