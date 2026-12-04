# Serve mode (`nodetto-cli serve`)

`nodetto-cli serve` runs a local HTTP server that serves the built Nodetto web
editor alongside a workspace-confined file API, letting you view and edit local
`.jsonl` diagrams in a web browser with live reload.

## Quick start

```bash
# Serve the current directory on http://127.0.0.1:4747/
nodetto-cli serve

# Serve a specific workspace directory and open it in the browser
nodetto-cli serve ./diagrams --open

# Serve the directory containing schema.jsonl and open schema.jsonl on startup
nodetto-cli serve ./diagrams/schema.jsonl --open

# Serve read-only on an ephemeral port
nodetto-cli serve ./diagrams --port 0 --readonly
```

Both the Bun CLI (`bun apps/cli/src/main.ts serve ...`) and the compiled native
`nodetto-cli` binary implement the same flags, HTTP API, SSE event stream, and
security model.

## CLI flags

```text
nodetto-cli serve [path] [--host <host>] [--port <port>] [--open|--no-open] [--readonly] [--assets-dir <dir>] [--token <token>]
```

| Argument / Flag | Default | Behavior |
| --- | --- | --- |
| `[path]` | Current working directory | Optional existing directory or regular file. When a file is given, its parent directory becomes the workspace root and the file opens automatically on startup. Missing or non-file/non-directory paths exit with code `2`. |
| `--host <host>` | `127.0.0.1` | Bind host (`127.0.0.1`, `localhost`, `::1`, `[::1]`, or a non-loopback address such as `0.0.0.0` or a LAN IP). Non-loopback hosts require `--token`. |
| `--port <port>` | `4747` | TCP port in `0..=65535`. Pass `0` to let the OS choose an ephemeral free port. |
| `--open` / `--no-open` | `--no-open` | Opens the startup URL in the default browser without invoking a shell (`/usr/bin/open` on macOS, `xdg-open` on Linux, `rundll32.exe url.dll,FileProtocolHandler` on Windows). Last flag wins if both are supplied. |
| `--readonly` | `false` | Disables all workspace mutations (`PUT /api/file`, `POST /api/attachments`, `POST /api/autosave-path` return `403`), performs zero filesystem writes, and disables Save/Save As/autosave in the browser UI. |
| `--assets-dir <dir>` | Auto-discovered | Directory containing the built `apps/desktop` web assets (`index.html`). |
| `--token <token>` | Auto-generated on loopback | Explicit session token (`1..=256` printable non-whitespace ASCII characters). Mandatory on non-loopback binds. |
| `--help` / `-h` | — | Prints help for `serve` and exits `0`. |

Press `Ctrl-C` (`SIGINT`) or send `SIGTERM` to close active SSE streams, stop
file watching, and exit cleanly with code `0`.

## Browser workflow

When opened outside the Tauri desktop app, the editor queries
`GET /api/bootstrap`. When serve mode is detected:

- On loopback binds, the browser bootstraps automatically without prompting for
  a token.
- On non-loopback binds, `nodetto-cli serve` prints a `Browser URL` containing
  `#token=<percentEncodedToken>`. The browser extracts the token from the URL
  fragment, scrubs `#token=...` from the address bar via
  `history.replaceState`, and sends it in `X-Nodetto-Token` (and `?token=` on
  the SSE stream).
- If `[path]` was a file (or `?file=<relPath>` is present in the URL query),
  the editor opens that diagram automatically.
- In `--readonly` mode, the editor switches to manual mode, displays a
  `Read-only` status chip, and disables Save, Save As, and autosave while
  keeping Open, Reload, Recent, browser export downloads, and live reload
  active.

## Workspace file picker

Open and Save As in the browser use a workspace-confined `<dialog>` file picker
backed by `GET /api/files?dir=<dir>`:

- Directories are listed first, followed by files in sorted order; hidden
  dot-prefixed entries and symlinks escaping the workspace are omitted.
- Breadcrumb and parent navigation stay strictly inside the workspace root.
- An instant filename filter and keyboard navigation let you locate diagrams
  quickly.
- Save As pre-fills the filename (appending `.jsonl` when no extension is
  entered), rejects illegal path characters, and warns before overwriting an
  existing file.

## Live reload with `nodetto-cli` and AI agents

Each browser tab subscribes to `GET /api/events` (Server-Sent Events) with its
own `clientId` and registers its active diagram via `POST /api/watch`:

- Editing the open `.jsonl` file with `nodetto-cli` (or an AI agent using
  `nodetto-cli` / MCP) triggers an immediate `file-changed` event so the
  browser reloads or merges the changes live.
- Multiple browser tabs maintain independent watches. Closing one tab does not
  affect other tabs.
- When two tabs view the same file and one tab saves, the saving tab suppresses
  its own echo (digest-aware 500 ms window) while the other tab receives
  `file-changed` immediately; an external edit with a different content digest
  notifies both tabs.
- If the SSE stream drops transiently, the browser re-registers its active
  watch on reconnect and reconciles any edits made during the disconnect gap.

`nodetto-cli serve` must be started directly from a terminal, not invoked as an
MCP tool (calling `serve` through MCP returns exit code `2` immediately so the
stdio server never hangs).

## Security model

### Network and CSRF defense

- **Loopback default**: Binds to `127.0.0.1:4747` by default. Non-loopback
  binds refuse to start without an explicit `--token` and never disclose the
  token in `/api/bootstrap`.
- **Host and Origin checks**: Every request requires a valid `Host` header
  matching the bound port and host policy (blocking DNS rebinding). Any present
  `Origin` header must match the `http://<host>:<port>` origin of the request
  (blocking cross-origin CSRF). The server never sends `Access-Control-Allow-*`
  headers.
- **Token enforcement**: API routes require `X-Nodetto-Token` (constant-time
  comparison). `GET /api/events` accepts `X-Nodetto-Token` or RFC 3986
  percent-encoded `?token=` (without `+`-as-space mangling).
- **Security headers and limits**: Every response sets
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and
  `Cache-Control` (`no-store` on `/api/*` and `index.html`; `no-cache` on
  static assets). Document and attachment payloads are capped at 32 MiB; JSON
  control bodies are capped at 64 KiB.

### Read-only mode (`--readonly`)

- Rejects `PUT /api/file`, `POST /api/attachments`, and
  `POST /api/autosave-path` with HTTP `403`.
- Performs strictly zero filesystem writes, including at startup for nested
  asset layouts (never creating trust directories or pin files, while still
  verifying any pre-existing trust pin read-only).

### Kernel-enforced workspace and attachment confinement

- **Logical path normalization** (proved in Lean 4, `Nodetto.Serve`): rejects
  `..`, `.`, leading/trailing slashes, backslashes, control characters, colons,
  and paths exceeding 1,024 UTF-8 bytes; attachment paths additionally reject
  `%`, `?`, `#`, and leading/trailing segment whitespace and stay strictly
  inside both the owning document directory and the workspace root.
- **Physical confinement through commit**: Both Bun (`serve-fs.ts` via
  `bun:ffi`) and native Rust (`serve_fs.rs`) pin the workspace root at startup
  and enforce symlink rejection and root confinement inside the OS kernel:
  - **macOS (XNU)**: root-anchored `openat`, `renameatx_np`, and `unlinkat`
    with `*_NOFOLLOW_ANY | *_RESOLVE_BENEATH` and `RENAME_EXCL`.
  - **Linux (kernel >= 5.19, Landlock ABI >= 2)**: outer Landlock VFS ruleset
    paired with `openat2(RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)`, root-staged
    `renameat2`, and single-use stacked Landlock threads/workers for attachment
    publication (`root_fd` + `doc_dir_fd`).
  - **Windows**: pinned directory handles omitting `FILE_SHARE_DELETE` paired
    with `NtCreateFile(FILE_OPEN_REPARSE_POINT)`, `GetFinalPathNameByHandleW`,
    `NtQueryDirectoryFile`, and `SetFileInformationByHandle` (`FileRenameInfo`
    / `FileDispositionInfo`).
- **Root-overlap topology protection**:
  - Equal roots or an `--assets-dir` containing the workspace root fail closed
    at startup with exit code `2`.
  - Sibling/disjoint `--assets-dir` roots are isolated on separate pinned roots.
  - When the built SPA is nested inside the workspace (e.g., running from a
    repository checkout with `apps/desktop/dist`), static assets are loaded at
    startup from the transitive `index.html` reference graph into an immutable
    in-memory snapshot verified against an out-of-workspace SHA-256 trust pin
    (overridable via `NODETTO_SERVE_TRUST_DIR`), unreferenced files return
    `404`, workspace API access to the nested assets directory returns `403`,
    and tampering with any referenced asset causes subsequent startups to fail
    closed with exit code `2`.

## Asset discovery

When locating the built `apps/desktop` web assets directory (must contain
`index.html`), `nodetto-cli serve` checks in order:

1. `--assets-dir <dir>` (fails with exit code `2` if invalid; never falls back)
2. `NODETTO_SERVE_ASSETS_DIR` environment variable (fails with exit code `2` if
   set and invalid)
3. Runtime default locations:
   - **Bun CLI**: `<repoRoot>/apps/desktop/dist`
   - **Native Rust `nodetto-cli`**:
     1. `<exeDir>/../share/nodetto/web` (Homebrew / Linux package layout)
     2. `<exeDir>/../Resources/web` (macOS `.app` bundle layout)
     3. `<exeDir>/web` (release archive layout)
     4. `<ancestor>/apps/desktop/dist` (walking up at most 5 parent directories
        from `<exeDir>` when `<ancestor>/Cargo.toml` exists)

If no valid directory is found, `nodetto-cli serve` exits with code `2` and
instructs you to run `bun run build` or pass `--assets-dir <dir>`.
