# serve-05-native-deps-policy

- Wave 1, `dependsOn: []` (continuation from `e9e3f23`; `serve-01-formal-model` is already committed on HEAD).
- Design source: `design-docs/specs/design-serve-mode.md` (§3, §4.1, §4.2, §6, §8.2, §10, §11) and `design-docs/specs/design-formal-verification.md` (§3 B9, §6.10, §7).
- Owned `writePaths`: `apps/cli/native/Cargo.toml`, `Cargo.lock`, `apps/cli/native/src/serve_policy.rs`, `apps/cli/native/src/main.rs`, `impl-plans/progress/serve-05-native-deps-policy.md`, `tmp/serve-s1013/serve-05-native-deps-policy`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Add the exact lockfile-closed dependencies to `apps/cli/native/Cargo.toml` (amending ONLY `nodetto-cli`'s dependency list in `Cargo.lock` with zero new external packages and zero `tokio/signal`), implement `apps/cli/native/src/serve_policy.rs` mirroring `Nodetto.Serve.Model`, wire `mod serve_policy;` in `main.rs`, and verify conformance against `formal/vectors/serve.json` plus a locked release build.
Non-goals: do not implement `serve_fs.rs`, `serve_watch.rs`, or `serve.rs`, do not edit `crates/native`, and do not change any unrelated crate versions in `Cargo.lock`.

## Exact File-Level Changes

1. `apps/cli/native/Cargo.toml`:
   - Add already-locked features `"net"`, `"sync"`, `"time"` to `tokio` (DO NOT enable `"signal"` — `signal-hook-registry` is absent from `Cargo.lock`).
   - Add direct dependencies matching versions already in `Cargo.lock`: `hyper = { version = "1", features = ["http1", "server"] }`, `hyper-util = { version = "0.1", features = ["tokio"] }`, `http = "1"`, `http-body-util = "0.1"`, `bytes = "1"`, `notify = "8"`, `sha2 = "0.10"`, `percent-encoding = "2"`.
   - Add `[target.'cfg(unix)'.dependencies]`: `libc = "0.2"`.
   - Add `[target.'cfg(windows)'.dependencies]`: `windows-sys = { version = "0.61", features = ["Win32_Foundation", "Win32_Storage_FileSystem", "Win32_System_Console", "Win32_System_IO", "Wdk_Foundation", "Wdk_Storage_FileSystem"] }`.
2. `Cargo.lock`:
   - Refresh offline (`CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo check --offline -p nodetto-cli`) so ONLY `[[package]] name = "nodetto-cli"` dependency edges update, with ZERO new `[[package]]` entries and ZERO version bumps.
3. `apps/cli/native/src/serve_policy.rs`:
   - Implement exact Rust mirrors of every `Nodetto.Serve.Model` type (`ServeConfigInput`, `ConfigError`, `ServePolicy`, `HostPort`, `HttpMethod`, `RouteClass`, `AuthDecision`, `RequestContext`, `SelfWrite`, `WatchState`) and function (`MAX_REL_PATH_BYTES = 1024`, `MAX_TOKEN_BYTES = 256`, `SELF_WRITE_WINDOW_MS = 500`, `is_safe_segment_char`, `is_valid_segment`, `is_valid_attachment_segment`, `normalize_rel_path` -> `Option<Vec<String>>`, `normalize_attachment_path` -> `Option<Vec<String>>`, `is_within_root`, `is_strict_descendant`, `resolve_in_workspace`, `resolve_attachment_in_workspace`, `canonical_host`, `is_loopback_host`, `is_wildcard_host`, `is_valid_token_char`, `is_valid_token`, `validate_serve_config`, `parse_port`, `parse_host_port`, `parse_origin`, `is_allowed_host`, `is_allowed_method`, `authorize_request` with constant-time byte XOR fold, `watch_set`, `watch_clear`, `record_self_write`, `on_fs_event`).
   - Add `#[cfg(test)] mod tests` loading `../../../formal/vectors/serve.json` (via `env!("CARGO_MANIFEST_DIR")`) and asserting every case across all 7 §7 vector groups (`normalizeRelPath`, `resolveInWorkspace`, `resolveAttachmentInWorkspace`, `isWithinRoot`, `validateServeConfig`, `authorizeRequest`, `onFsEvent`) matches identically, plus RFC 3986 percent-encoding/decoding round-trip for `local+demo%20&a=b`.
4. `apps/cli/native/src/main.rs`: add `mod serve_policy;` only (preserve `#[tokio::main(flavor = "current_thread")]` and all existing CLI/MCP behavior).

## Pitfalls & Invariants

- Never enable `tokio/signal` or add any crate absent from `Cargo.lock`.
- Always pass `CARGO_TERM_QUIET=true` and `CARGO_TARGET_DIR=target/serve-cli` to cargo commands.
- `str::len()` in Rust is already UTF-8 byte length; match Lean's `utf8ByteLen` on valid scalar strings.
- Do not touch `crates/native/src/fs.rs` or `crates/native/src/attachments.rs`.

## Verification

- `mkdir -p tmp/serve-s1013/serve-05-native-deps-policy`
- `rustfmt --edition 2021 --check apps/cli/native/src/serve_policy.rs apps/cli/native/src/main.rs > tmp/serve-s1013/serve-05-native-deps-policy/fmt.log 2>&1`
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo test -p nodetto-cli serve_policy > tmp/serve-s1013/serve-05-native-deps-policy/test.log 2>&1`
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo build --locked --release -p nodetto-cli > tmp/serve-s1013/serve-05-native-deps-policy/build-locked.log 2>&1`
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo clippy -p nodetto-cli --all-targets -- -D warnings -A dead_code > tmp/serve-s1013/serve-05-native-deps-policy/clippy.log 2>&1`

## Acceptance Criteria & Progress Log

- `Cargo.lock` adds zero new external packages; `cargo build --locked --release -p nodetto-cli`, `cargo test -p nodetto-cli serve_policy`, `rustfmt --check`, and `clippy -D warnings` all exit 0.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-05-native-deps-policy.md`.
