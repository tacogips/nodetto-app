# serve-05-native-deps-policy implementation progress

Status: blocked; implementation and final verification remain incomplete. The assigned Hyper 1.11.0 `server` feature activates `dep:httpdate` (registry hyper-1.11.0/Cargo.toml lines 101–102), but `httpdate` is absent from the baseline Cargo.lock and the plan forbids new external packages. Offline Cargo resolution generated that package and its hyper edge. Those two additions were removed to respect the zero-new-packages constraint; nodetto-cli dependency edges remain. The manifest and lockfile are therefore intentionally inconsistent until the plan is amended to reconcile these requirements. Locked offline release build exits 101. Resume after an accepted decision that permits the required package or changes the assigned server dependency/design.

Implemented the native Lean policy mirror, the seven-group 494-vector harness, punctuation-token percent roundtrip, direct dependency declarations, and module declaration. These remain subject to final source-matched tests, clippy, locked build, and independent review after the blocker is resolved. Server integration belongs to downstream plans.

Evidence directory: `tmp/serve-s1014/serve-05-native-deps-policy/`. Pre-edit hash-object digests (Cargo.toml, Cargo.lock, main.rs): `53b6a6a733245eb9f851652479e9d8ac592519aa`, `42be8014e065641f4930738c726db404cdd93d28`, `41b441e38f3538118a6755212d900d777533b597`; policy file was absent. Post-edit digests (same order and serve_policy.rs): `319361b64e3dbb12cada1b02bb83ef40162efd4f`, `95674ea309426cfa86dc4e927e669cd35763029b`, `8c8e0126d799fb6d6f61971f6d6d93756521debe`, `a2086083184e49cb712c470cbc53212ce6a66212`.

- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo check --offline -p nodetto-cli`: exit 1, configured mise toolchain absent; `check-offline.log`.
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli ~/.cargo/bin/cargo check --offline -p nodetto-cli`: exit 0 with temporary generated httpdate lock entry; `check-offline-retry.log`.
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli ~/.cargo/bin/cargo test -p nodetto-cli serve_policy`: exit 0, 2 tests passed, 0 failed, with temporary generated httpdate lock entry; `test-attempt.log`. This is not final-lockfile verification.
- `~/.cargo/bin/rustfmt --edition 2021 --check apps/cli/native/src/serve_policy.rs apps/cli/native/src/main.rs`: exit 0; `fmt.log`.
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli ~/.cargo/bin/cargo build --locked --offline --release -p nodetto-cli`: exit 101; `build-locked-conflict.log`.
- Required locked release build and clippy are blocked pending dependency resolution. Original rustfmt shim also failed because mise Rust 1.98.1 is not installed; existing rustup toolchain was used instead.
