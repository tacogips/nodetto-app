# serve-08-native-server-wiring progress

Completed native Rust serve watcher, HTTP/1.1 + SSE server, CLI wiring, and removal of temporary `#![allow(dead_code)]` from `serve_policy.rs`.

## Summary of Changes

- `apps/cli/native/src/serve_watch.rs`: Implemented confined descriptor-bound `ServeWatchManager` with per-client `WatchState`, shared target ref-counting, 100ms Tokio poll loop (active only while targets exist), 20s `: keepalive\n\n` pings, 4-way `WatchReadProbe` handling (`ParentDenied` parent-wide teardown with zero SSE events, `LeafDenied` single-path teardown preserving sibling tabs, `Deleted` transition notifications, `Present` SHA-256 digest diffing), writer-scoped `record_self_write_bytes`, and `StreamGuard` disconnect cleanup.
- `apps/cli/native/src/serve.rs`: Implemented CLI arg parsing and asset discovery (`parse_serve_args`), RFC 3986 percent-encoding/decoding, shell-free `--open` launcher, startup stdout banner, Linux Landlock sandbox activation after `--open`, `hyper` HTTP/1.1 + SSE server covering all §5.1/§5.2 routes with §4.2/§4.3 security headers and payload limits, and async-signal-safe `SIGINT`/`SIGTERM` graceful shutdown (Unix `libc` self-pipe + `AsyncFd`, Windows `SetConsoleCtrlHandler`).
- `apps/cli/native/src/main.rs`: Wired `mod serve;` and `mod serve_watch;`, kept `#[tokio::main(flavor = "current_thread")]`, extended `--cwd <dir>` to accept `serve` or `mcp`, and dispatched `serve` (excluding `--help`/`-h`) to `serve::run`.
- `apps/cli/native/src/serve_policy.rs`: Removed temporary `#![allow(dead_code)]`.

## Digests (`git hash-object`)

Pre-edit:
- `apps/cli/native/src/serve_policy.rs`: `9981f1c5e522af3748a7df4f1db88f190443eb67`
- `apps/cli/native/src/main.rs`: `633f11b3aef17fe72cb64286ce621eca635c28fb`
- `apps/cli/native/src/serve_watch.rs`: absent
- `apps/cli/native/src/serve.rs`: absent

Post-edit:
- `apps/cli/native/src/serve_policy.rs`: `a2086083184e49cb712c470cbc53212ce6a66212`
- `apps/cli/native/src/main.rs`: `65109aef46460f26dd65b67d1793d41755122e40`
- `apps/cli/native/src/serve_watch.rs`: `4edb4ad63027670f0a2b11eb38984ea7f92534f1`
- `apps/cli/native/src/serve.rs`: `eb2724b729c47ad8916696579565e89311bd5006`

## Verification

- `test -z "$(rg -n '^#!\[allow\(dead_code\)\]' apps/cli/native/src/serve_policy.rs)"`: exit 0
- `rustfmt --edition 2021 --check apps/cli/native/src/serve_policy.rs apps/cli/native/src/serve_fs.rs apps/cli/native/src/serve_watch.rs apps/cli/native/src/serve.rs apps/cli/native/src/main.rs`: exit 0
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo test --offline -p nodetto-cli serve`: exit 0 (22 passed, 0 failed)
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo clippy --offline -p nodetto-cli --all-targets -- -D warnings`: exit 0
