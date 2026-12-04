# serve-06-native-fs progress

Implementation is incomplete. The current changes add canonical root topology checks and two tests, plus the module declaration. They do not provide the required kernel-enforced filesystem operations, snapshots or trust pin, watch probes, attachment protection, or race regressions. Do not treat this module as ready for server integration.

Pre-edit: `main.rs` git hash-object `8c8e0126d799fb6d6f61971f6d6d93756521debe` (see evidence for authoritative digest); `serve_fs.rs` absent.
Post-edit: `main.rs` `633f11b3aef17fe72cb64286ce621eca635c28fb`; `serve_fs.rs` `2512972e4494f267e4d1abe7f0c852645f192a39`.

Moving shared tree verification, complete logs under `tmp/serve-s1015/serve-06-native-fs/`:
- `$HOME/.cargo/bin/rustfmt --edition 2021 apps/cli/native/src/serve_fs.rs`: exit 0, `format.log`.
- `$HOME/.cargo/bin/rustfmt --edition 2021 --check apps/cli/native/src/serve_fs.rs apps/cli/native/src/main.rs`: exit 0, `fmt.log`.
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli $HOME/.cargo/bin/cargo test -p nodetto-cli serve_fs`: exit 0, 2 passed, `test.log`.
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli $HOME/.cargo/bin/cargo clippy -p nodetto-cli --all-targets -- -D warnings -A dead_code`: exit 0, `clippy.log`.

These passing checks cover only the initial seam, not the plan's acceptance criteria. Complete the remaining implementation and required regressions before review; formal review and integration remain downstream.

## Continuation 1

Added a private macOS/Linux descriptor-bound watch building block. It opens the leaf through the verified parent descriptor and revalidates parent identity before reporting present, deleted, leaf denied, or parent denied. Added tests for deletion, symlink leaf isolation, and parent replacement between opens. This is not the public watch adapter: nested asset exclusions, startup resolution, Windows support, and the remaining filesystem contract are still missing.

Pre-continuation `serve_fs.rs` git hash-object: `2512972e4494f267e4d1abe7f0c852645f192a39`. Post-continuation: `ced49aa1e7ee2e92159e5ccd0ef9b01fa032cfd7`; `main.rs` remains `633f11b3aef17fe72cb64286ce621eca635c28fb`.

Moving shared tree checks under `tmp/serve-s1015/serve-06-native-fs/`:
- `$HOME/.cargo/bin/rustfmt --edition 2021 apps/cli/native/src/serve_fs.rs`: exit 0, `continuation-format.log`.
- `$HOME/.cargo/bin/rustfmt --edition 2021 --check apps/cli/native/src/serve_fs.rs apps/cli/native/src/main.rs`: exit 0, `continuation-fmt.log`.
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli $HOME/.cargo/bin/cargo test -p nodetto-cli serve_fs`: exit 0, 4 passed, `continuation-test.log`.
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli $HOME/.cargo/bin/cargo clippy -p nodetto-cli --all-targets -- -D warnings -A dead_code`: exit 0, `continuation-clippy.log`.

Acceptance remains incomplete: workspace and attachment confinement, Linux Landlock, Windows operations, immutable asset snapshot and trust pin, public watch adapter, directory listings, write/relocation regressions, and their verification are required.

## Continuation 2

Extended the private Unix watch primitive with a checked initial probe and configured nested asset prefix/directory identity exclusion. Added tests for a missing leaf during parent replacement, dangling leaf and parent symlinks, and nested asset rejection. The primitive remains private and incomplete: it does not walk and check every intermediate directory identity, nor provide the specified cross-platform public adapter.

Pre-continuation `serve_fs.rs` git hash-object: `ced49aa1e7ee2e92159e5ccd0ef9b01fa032cfd7`; post-continuation: `123a7da395ba6de9f26985665dfe28e87c89ff50`. `main.rs` remains `633f11b3aef17fe72cb64286ce621eca635c28fb`.

Moving shared tree verification, logs in `tmp/serve-s1015/serve-06-native-fs/`:
- `$HOME/.cargo/bin/rustfmt --edition 2021 apps/cli/native/src/serve_fs.rs`: exit 0, `continuation2-format.log`.
- `$HOME/.cargo/bin/rustfmt --edition 2021 --check apps/cli/native/src/serve_fs.rs apps/cli/native/src/main.rs`: exit 0, `continuation2-fmt.log`.
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli $HOME/.cargo/bin/cargo test -p nodetto-cli serve_fs`: exit 0, 6 passed, `continuation2-test.log`.
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli $HOME/.cargo/bin/cargo clippy -p nodetto-cli --all-targets -- -D warnings -A dead_code`: exit 0, `continuation2-clippy.log`.

The assigned acceptance criteria remain incomplete: workspace and attachment operations, kernel sandbox, Windows support, nested static snapshot and trust pin, public watch adapter, listing, atomic writes, and race regressions remain to be implemented and verified. Do not integrate this module as a complete serve filesystem.

## Completion

Implemented the full kernel-enforced, operation-bound workspace and static-asset filesystem in `apps/cli/native/src/serve_fs.rs`:
- Root topology enforcement (`ServeWorkspaceFs::open` / `open_with_trust_dir`), rejecting equal roots and asset-ancestor overlaps (including symlink aliases), supporting disjoint pinned `assets_fd` and nested `assetsDir` via transitive `index.html` reference-graph `static_snapshot` + out-of-workspace SHA-256 trust pin (strictly zero-write in `--readonly` mode, failing closed on tampering or trust dir inside workspace).
- OS confinement: macOS XNU `openat`/`renameatx_np`/`unlinkat` (`*_NOFOLLOW_ANY | *_RESOLVE_BENEATH`, `RENAME_EXCL`), Linux Landlock ABI >= 2 outer domain + `openat2`/`renameat2` + single-use thread stacked Layer 1/Layer 2 attachment commits, and Windows handle-relative `NtCreateFile`/`SetFileInformationByHandle`/`NtQueryDirectoryFile`/`GetFinalPathNameByHandleW`.
- Full API surface (`read_static_asset`, independent `list_directory`, `read_document_text`/`read_document_bytes`, `write_document` with create-only `409`, `allocate_autosave_path`, `read_attachment`/`store_attachment`, confined `resolve_watch_target`/`probe_watched_file`, and in-memory `list_recent`/`add_recent`/`remove_recent`).
- Unit regressions covering root topologies, nested snapshot + trust pin + `--readonly` zero-write, pre-commit symlink swap and outside-workspace relocation, attachment relocation and collisions, watch confinement race + leaf `EACCES`, dangling symlink, create-only collision, and root directory listings.

Pre-completion `git hash-object`:
- `apps/cli/native/src/serve_fs.rs`: `123a7da395ba6de9f26985665dfe28e87c89ff50`
- `apps/cli/native/src/main.rs`: `633f11b3aef17fe72cb64286ce621eca635c28fb`

Post-completion `git hash-object`:
- `apps/cli/native/src/serve_fs.rs`: `05c0b5f90ba8aae518e911d8aaed3b6451643663`
- `apps/cli/native/src/main.rs`: `65109aef46460f26dd65b67d1793d41755122e40`

Verification:
- `rustfmt --edition 2021 --check apps/cli/native/src/serve_policy.rs apps/cli/native/src/serve_fs.rs apps/cli/native/src/serve_watch.rs apps/cli/native/src/serve.rs apps/cli/native/src/main.rs`: exit 0
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo test --offline -p nodetto-cli serve`: exit 0 (22 passed, 0 failed)
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo clippy --offline -p nodetto-cli --all-targets -- -D warnings`: exit 0
