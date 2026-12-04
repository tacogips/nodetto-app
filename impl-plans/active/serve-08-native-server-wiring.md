# serve-08-native-server-wiring

- Wave 4, `dependsOn: ["serve-06-native-fs", "serve-07-bun-server-wiring"]` (chaining after `serve-07` ensures `apps/cli/native/build.rs` bundles `COMMAND_HELP.serve` and `runCli` refusal cleanly with zero concurrent edits to `apps/cli/src/{commands,help}.ts`).
- Design source: `design-docs/specs/design-serve-mode.md` (§3, §4, §5, §6, §8.2, §10, §11).
- Owned `writePaths`: `apps/cli/native/src/serve_policy.rs`, `apps/cli/native/src/serve_watch.rs`, `apps/cli/native/src/serve.rs`, `apps/cli/native/src/main.rs`, `impl-plans/progress/serve-08-native-server-wiring.md`, `tmp/serve-s1013/serve-08-native-server-wiring`, `target`, `tmp/cad3d`, `formal/.lake` (Step 4 MUST mirror `apps/cli/native/src/serve_policy.rs` in the `serve-08-native-server-wiring` dispatch manifest entry).
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Implement the native Rust file watcher + per-client SSE manager (`serve_watch.rs`) and `hyper` HTTP/1.1 + SSE server (`serve.rs`) with full parity to the Bun CLI, async-signal-safe `SIGINT`/`SIGTERM` graceful shutdown (Unix `libc` self-pipe, Windows `SetConsoleCtrlHandler`), startup `serve` + `--cwd <dir> serve` dispatch in `main.rs`, and removal of the temporary `#![allow(dead_code)]` attribute from `apps/cli/native/src/serve_policy.rs` once its consumers are wired.
Non-goals: do not edit `Cargo.toml`, `Cargo.lock`, `crates/native`, or TypeScript files; do not change `#[tokio::main(flavor = "current_thread")]` in `main.rs` (required for Linux Landlock inheritance!).

## Exact File-Level Changes

1. `apps/cli/native/src/serve_watch.rs`:
   - **Confined descriptor-bound change detector (§6 — ZERO pathname `notify` registration)**:
     - Per-client `subscriptions: HashMap<String, ClientSubscription>` owning its own `serve_policy::WatchState`, bound `(parent_rel, dir_id, rel_path)` target key, and SSE `tokio::sync::mpsc::UnboundedSender<String>` sinks; shared `watched_targets` table polled every 100ms by a single Tokio interval task (active ONLY while watched targets exist) plus 20s `: keepalive\n\n` pings.
     - `set_watch` calls `fs.resolve_watch_target(rel_path)` strictly via pinned `root_fd`/`root_handle` (rejecting symlinks, escapes, and nested `assetsDir` with `403`, missing parent with `404`), records the initial confined probe digest, and updates ONLY `client_id`'s `WatchState`.
     - `record_self_write_bytes` records `record_self_write` ONLY on the writing `client_id`'s `WatchState` and immediately runs a confined probe/dispatch pass for `rel_path` so writer suppression occurs immediately inside the 500ms window and sibling tabs receive `file-changed` immediately.
     - On each probe pass, call `fs.probe_watched_file(&rel_path, &expected_parent_dir_id)` (never unconfined `std::fs::read`):
       - `WatchReadProbe::ParentDenied` -> emit ZERO SSE events and perform **parent-wide teardown**, clearing all subscriptions and watched targets bound to that invalidated `(parent_rel, dir_id)`!
       - `WatchReadProbe::LeafDenied` -> emit ZERO SSE events for `rel_path` and scope teardown **ONLY to subscriptions watching `rel_path`**, preserving unrelated sibling tabs (e.g. `b.jsonl`) sharing the same verified parent directory!
       - `WatchReadProbe::Deleted` -> on `present -> deleted` transition, evaluate `serve_policy::on_fs_event` with empty digest `""` so genuine in-workspace deletion emits `file-changed`.
       - `WatchReadProbe::Present(bytes)` -> compute SHA-256 hex digest (`sha2::Sha256`); on digest change or `deleted -> present`, evaluate `serve_policy::on_fs_event` independently per subscription so `record_self_write` suppresses only the writing `clientId`.
     - Disconnect cleanup clears idle `clientId`'s watch and stops the poll interval when no targets remain.
2. `apps/cli/native/src/serve.rs`:
   - CLI arg parser, path/asset discovery (exact §3.1-§3.4 parity with `serve-args.ts`, including fail-fast exit `2` for invalid `NODETTO_SERVE_ASSETS_DIR`), RFC 3986 percent-encoding (`percent-encoding` non-alphanumeric set matching JS `encodeURIComponent`), shell-free `--open` launcher (`/usr/bin/open` on macOS, `xdg-open` on Linux, Windows `rundll32.exe url.dll,FileProtocolHandler <url>` with no `cmd /c`).
   - Startup order: parse/validate -> pin `ServeWorkspaceFs::open(..., policy.readonly)` (passing `policy.readonly` so `--readonly` performs strictly zero filesystem writes during nested-asset startup while still verifying any pre-existing trust pin!) -> bind `tokio::net::TcpListener` -> update `policy.bound_port` from `listener.local_addr()?.port()` -> print startup stdout banner -> spawn `--open` child if requested -> call `fs.activate_process_sandbox()` (Linux outer Landlock, read-only on `root_fd` when `policy.readonly`) -> start `ServeWatchManager` -> serve `hyper` HTTP/1.1 connections (`http1::Builder::new().serve_connection(...)`) until shutdown signal.
   - Graceful shutdown without `tokio/signal`:
     - Unix (`cfg(unix)`): async-signal-safe `libc::pipe` (non-blocking `O_CLOEXEC`) + `libc::sigaction` for `SIGINT` & `SIGTERM` writing 1 byte to pipe; async wait via `tokio::io::unix::AsyncFd` (already enabled by `tokio/net`).
     - Windows (`cfg(windows)`): `SetConsoleCtrlHandler` notifying an atomic/oneshot shutdown channel.
   - Route dispatch & security headers identical to §4.2, §5.1, §5.2 (`GET /api/bootstrap`, `/api/files`, `/api/file`, `/api/file-bytes`, `PUT /api/file` with `If-None-Match: *` and `X-Nodetto-Client`, `POST /api/autosave-path`, `GET/POST /api/attachments`, `GET/POST/DELETE /api/recent`, `POST/DELETE /api/watch`, `GET /api/events` streaming SSE).
   - `#[cfg(test)] mod tests`: unit tests for arg parsing, root-overlap startup exit `2`, `--readonly` nested first-start creating zero files/dirs in an absent/empty/read-only `NODETTO_SERVE_TRUST_DIR` while still failing closed exit `2` when an existing pin mismatches tampered `assets/app.js`, percent-encoding/decoding of `local+demo%20&a=b`, launcher args, confined watch regressions (symlink parent/leaf rejection `403`, transient swap producing zero foreign events while real edits/deletions notify, intervening parent replacement between parent check and leaf open returning `ParentDenied` with zero SSE events and parent-wide teardown, **shared-parent two-tab leaf isolation (both symlink leaf AND unreadable `EACCES` leaf under a still-valid parent)** preserving sibling tab on `LeafDenied` while `ParentDenied` tears down the parent group with zero out-of-bound SSE events, genuine in-workspace deletion emitting `file-changed`), and per-client watch/SSE behavior.
3. `apps/cli/native/src/main.rs`:
   - Add `mod serve_watch;` and `mod serve;`.
   - Extend `--cwd <dir>` check to accept `"mcp"` OR `"serve"`.
   - Dispatch `args.first() == Some("serve")` (when NOT `--help`/`-h`) to `serve::run(&args[1..]).await` (keeping `nodetto-cli serve --help` and `nodetto-cli help serve` routed through `engine::run` matching Bun help output!).
4. `apps/cli/native/src/serve_policy.rs`:
   - Remove the temporary `#![allow(dead_code)]` attribute after `serve_fs.rs`, `serve_watch.rs`, and `serve.rs` consume the policy functions, preserving policy behavior, Lean vector conformance, and all existing tests unchanged.

## Pitfalls & Invariants

- Keep `#[tokio::main(flavor = "current_thread")]` so `fs.activate_process_sandbox()` on Linux restricts the single Tokio thread cleanly before serving!
- Never decode `+` as space in SSE `?token=` or `?client=` query strings — use strict RFC 3986 percent-decoding (`percent_encoding::percent_decode_str`).
- Never emit `Access-Control-Allow-*` headers; emit `Cache-Control: no-store` on `/api/*` and `index.html`.
- Signal handler on Unix MUST be strictly async-signal-safe (only `libc::write` of 1 byte to self-pipe — never allocate, lock, or print inside the handler).

## Verification

- `mkdir -p tmp/serve-s1013/serve-08-native-server-wiring`
- `test -z "$(rg -n '^#!\[allow\(dead_code\)\]' apps/cli/native/src/serve_policy.rs)" > tmp/serve-s1013/serve-08-native-server-wiring/no-dead-code-allow.log 2>&1`
- `rustfmt --edition 2021 --check apps/cli/native/src/serve_policy.rs apps/cli/native/src/serve_watch.rs apps/cli/native/src/serve.rs apps/cli/native/src/main.rs > tmp/serve-s1013/serve-08-native-server-wiring/fmt.log 2>&1`
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo test -p nodetto-cli serve > tmp/serve-s1013/serve-08-native-server-wiring/test.log 2>&1`
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo build --locked --release -p nodetto-cli > tmp/serve-s1013/serve-08-native-server-wiring/build-locked.log 2>&1`
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo clippy -p nodetto-cli --all-targets -- -D warnings > tmp/serve-s1013/serve-08-native-server-wiring/clippy.log 2>&1`

## Acceptance Criteria & Progress Log

- `#![allow(dead_code)]` is absent from `apps/cli/native/src/serve_policy.rs`, and `rustfmt --check` (covering `serve_policy.rs`, `serve_watch.rs`, `serve.rs`, `main.rs`), `cargo test -p nodetto-cli serve`, `cargo build --locked --release -p nodetto-cli`, and `cargo clippy -p nodetto-cli --all-targets -- -D warnings` all exit 0.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-08-native-server-wiring.md`.
