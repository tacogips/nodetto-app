# serve-08-native-server-wiring

- Wave 5, `dependsOn: ["serve-06-native-fs", "serve-07-bun-server-wiring"]` (chaining after `serve-07` ensures `apps/cli/native/build.rs` bundles `COMMAND_HELP.serve` and `runCli` refusal cleanly with zero concurrent edits to `apps/cli/src/{commands,help}.ts`).
- Design source: `design-docs/specs/design-serve-mode.md` (§3, §4, §5, §6, §8.2, §10, §11).
- Owned `writePaths`: `apps/cli/native/src/serve_watch.rs`, `apps/cli/native/src/serve.rs`, `apps/cli/native/src/main.rs`, `impl-plans/progress/serve-08-native-server-wiring.md`, `tmp/serve-s1013/serve-08-native-server-wiring`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Implement the native Rust file watcher + per-client SSE manager (`serve_watch.rs`) and `hyper` HTTP/1.1 + SSE server (`serve.rs`) with full parity to the Bun CLI, async-signal-safe `SIGINT`/`SIGTERM` graceful shutdown (Unix `libc` self-pipe, Windows `SetConsoleCtrlHandler`), and startup `serve` + `--cwd <dir> serve` dispatch in `main.rs`.
Non-goals: do not edit `Cargo.toml`, `Cargo.lock`, `crates/native`, or TypeScript files; do not change `#[tokio::main(flavor = "current_thread")]` in `main.rs` (required for Linux Landlock inheritance!).

## Exact File-Level Changes

1. `apps/cli/native/src/serve_watch.rs`:
   - Per-client `subscriptions: HashMap<String, ClientSubscription>` owning its own `serve_policy::WatchState` and SSE `tokio::sync::mpsc::UnboundedSender<String>` sinks; ref-counted `notify` parent-directory watchers; 100ms debounce coalescing; 20s `: keepalive\n\n` pings.
   - Read watched file bytes strictly through `ServeWorkspaceFs::read_document_bytes` (never unconfined `std::fs::read`), compute SHA-256 hex digest (`sha2::Sha256`), and evaluate `serve_policy::on_fs_event` independently per subscription so `record_self_write` suppresses only the writing `clientId`.
   - Disconnect cleanup clears idle `clientId`'s watch and drops OS watchers at refcount 0.
2. `apps/cli/native/src/serve.rs`:
   - CLI arg parser, path/asset discovery (exact §3.1-§3.4 parity with `serve-args.ts`, including fail-fast exit `2` for invalid `NODETTO_SERVE_ASSETS_DIR`), RFC 3986 percent-encoding (`percent-encoding` non-alphanumeric set matching JS `encodeURIComponent`), shell-free `--open` launcher (`/usr/bin/open` on macOS, `xdg-open` on Linux, Windows `rundll32.exe url.dll,FileProtocolHandler <url>` with no `cmd /c`).
   - Startup order: parse/validate -> pin `ServeWorkspaceFs` -> bind `tokio::net::TcpListener` -> update `policy.bound_port` from `listener.local_addr()?.port()` -> print startup stdout banner -> spawn `--open` child if requested -> call `fs.activate_process_sandbox()` (Linux outer Landlock) -> start `ServeWatchManager` -> serve `hyper` HTTP/1.1 connections (`http1::Builder::new().serve_connection(...)`) until shutdown signal.
   - Graceful shutdown without `tokio/signal`:
     - Unix (`cfg(unix)`): async-signal-safe `libc::pipe` (non-blocking `O_CLOEXEC`) + `libc::sigaction` for `SIGINT` & `SIGTERM` writing 1 byte to pipe; async wait via `tokio::io::unix::AsyncFd` (already enabled by `tokio/net`).
     - Windows (`cfg(windows)`): `SetConsoleCtrlHandler` notifying an atomic/oneshot shutdown channel.
   - Route dispatch & security headers identical to §4.2, §5.1, §5.2 (`GET /api/bootstrap`, `/api/files`, `/api/file`, `/api/file-bytes`, `PUT /api/file` with `If-None-Match: *` and `X-Nodetto-Client`, `POST /api/autosave-path`, `GET/POST /api/attachments`, `GET/POST/DELETE /api/recent`, `POST/DELETE /api/watch`, `GET /api/events` streaming SSE).
   - `#[cfg(test)] mod tests`: unit tests for arg parsing, percent-encoding/decoding of `local+demo%20&a=b`, launcher args, and per-client watch/SSE behavior.
3. `apps/cli/native/src/main.rs`:
   - Add `mod serve_watch;` and `mod serve;`.
   - Extend `--cwd <dir>` check to accept `"mcp"` OR `"serve"`.
   - Dispatch `args.first() == Some("serve")` (when NOT `--help`/`-h`) to `serve::run(&args[1..]).await` (keeping `nodetto-cli serve --help` and `nodetto-cli help serve` routed through `engine::run` matching Bun help output!).

## Pitfalls & Invariants

- Keep `#[tokio::main(flavor = "current_thread")]` so `fs.activate_process_sandbox()` on Linux restricts the single Tokio thread BEFORE `notify` watcher threads spawn!
- Never decode `+` as space in SSE `?token=` or `?client=` query strings — use strict RFC 3986 percent-decoding (`percent_encoding::percent_decode_str`).
- Never emit `Access-Control-Allow-*` headers; emit `Cache-Control: no-store` on `/api/*` and `index.html`.
- Signal handler on Unix MUST be strictly async-signal-safe (only `libc::write` of 1 byte to self-pipe — never allocate, lock, or print inside the handler).

## Verification

- `mkdir -p tmp/serve-s1013/serve-08-native-server-wiring`
- `rustfmt --edition 2021 --check apps/cli/native/src/serve_watch.rs apps/cli/native/src/serve.rs apps/cli/native/src/main.rs > tmp/serve-s1013/serve-08-native-server-wiring/fmt.log 2>&1`
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo test -p nodetto-cli serve > tmp/serve-s1013/serve-08-native-server-wiring/test.log 2>&1`
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo build --locked --release -p nodetto-cli > tmp/serve-s1013/serve-08-native-server-wiring/build-locked.log 2>&1`
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo clippy -p nodetto-cli --all-targets -- -D warnings > tmp/serve-s1013/serve-08-native-server-wiring/clippy.log 2>&1`

## Acceptance Criteria & Progress Log

- `cargo test -p nodetto-cli serve`, `cargo build --locked --release -p nodetto-cli`, `rustfmt --check`, and `clippy -D warnings` all exit 0.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-08-native-server-wiring.md`.
