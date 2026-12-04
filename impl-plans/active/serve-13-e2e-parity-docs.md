# serve-13-e2e-parity-docs

- Wave 5, `dependsOn: ["serve-02-formal-proofs", "serve-07-bun-server-wiring", "serve-08-native-server-wiring", "serve-12-desktop-app-wiring"]`.
- Design source: `design-docs/specs/design-serve-mode.md` (§11 Verification and documentation) and `design-docs/specs/design-formal-verification.md` (§3 B9, §6.10, §7).
- Owned `writePaths`: `apps/cli/src/serve-e2e.test.ts`, `docs/serve-mode.md`, `docs/formal.md`, `README.md`, `impl-plans/progress/serve-13-e2e-parity-docs.md`, `tmp/serve-s1013/serve-13-e2e-parity-docs`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Implement the live HTTP end-to-end and Bun/native Rust CLI parity suite (`apps/cli/src/serve-e2e.test.ts`) covering every requirement in design §11, and write the user and formal-verification documentation (`docs/serve-mode.md`, `docs/formal.md`, `README.md`).
Non-goals: do not modify implementation source code unless blocked (report blocker instead), do not touch pre-existing `Nmesh`/`Overlap` open rows in `docs/formal.md`, and do not run workspace-wide `bun run typecheck` or `mise run verify` inside this plan (reserved for final integration).

## Exact File-Level Changes

1. `apps/cli/src/serve-e2e.test.ts` (imitate `apps/cli/src/mcp-stdio.test.ts` lines 13-28 for spawning Bun CLI and optional native Rust binary):
   - Always run the full live HTTP E2E suite against Bun CLI (`source`: `bun apps/cli/src/main.ts serve ...`), and ALSO run it against the compiled native Rust binary (`compiled`) whenever `process.env.NODETTO_CLI_TEST_BINARY` is set (failing fast if `NODETTO_CLI_TEST_BINARY` is set to a non-existent path, while succeeding with Bun CLI only when unset so plain `bun test`, `mise run test`, and `mise run verify` stay green!).
   - Test every required live scenario on BOTH CLIs:
     - **Root-overlap topologies (§3.2, §4.1)**:
       1. **Sibling `--assets-dir` outside workspace root** (containing `index.html` and `assets/app.js`): `GET /`, `HEAD /`, `GET /assets/app.js` succeed with required security headers and zero `Access-Control-Allow-*` headers; attempts to read `--assets-dir` via `/api/file` or escape `--assets-dir` into workspace via `GET` return `400`/`403`.
       2. **Overlap direction 1 — equal roots & asset root containing workspace (including symlink alias)**: BOTH Bun CLI and native Rust `nodetto-cli serve` fail closed at startup with exit code `2` and never serve workspace files over unauthenticated static routes.
       3. **Overlap direction 2 — build output nested inside workspace (repository-root layout) across restart (unreferenced `assets/private.svg` AND referenced `assets/app.js` replacement)**: using an isolated `NODETTO_SERVE_TRUST_DIR` outside the workspace, BOTH Bun CLI and native Rust `nodetto-cli serve` start cleanly (Run 1), serve `GET /`, `GET /assets/app.js`, transitively referenced `/assets/chunk.js`, `/assets/manifold-test.wasm`, and `/assets/app.css` from the `index.html` transitive reference-graph immutable startup `staticSnapshot` + out-of-workspace SHA-256 trust pin, do NOT expose workspace files outside `assetsDir` over unauthenticated static routes, omit the nested `assetsDir` from parent `GET /api/files`, and reject `PUT /api/file`, `POST /api/attachments`, `GET /api/file`, and `POST /api/watch` targeting files inside the nested `assetsDir` with HTTP `403` (leaving on-disk and served build files untouched). Then: (a) place unreferenced allowed-path/allowed-extension **`assets/private.svg`** plus `nested/leaked.jsonl` and `nested/leaked.js` under the nested `assetsDir`, assert `GET` returns `404` in Run 1, **restart BOTH CLIs on the same on-disk fixture + `NODETTO_SERVE_TRUST_DIR` without rebuilding (Run 2)**, and assert BOTH CLIs start cleanly, STILL return `404` for `/assets/private.svg`, `/nested/leaked.jsonl`, and `/nested/leaked.js`, and serve `GET /` and every referenced SPA asset unchanged; (b) **referenced-asset replacement across restart**: overwrite referenced **`assets/app.js`** on disk with different inert bytes while Run 2 is running, assert Run 2 STILL serves the original verified bytes from `staticSnapshot`, then **restart BOTH CLIs on the same tampered fixture + `NODETTO_SERVE_TRUST_DIR` (Run 3)** in BOTH writable AND `--readonly` modes and assert BOTH Bun CLI and native Rust `nodetto-cli serve` **fail closed at startup with exit code `2`** (never serving replacement bytes, with zero writes to `NODETTO_SERVE_TRUST_DIR`!); (c) **first-start `--readonly` zero-write nested-SPA parity check**: launch BOTH Bun CLI and native Rust `nodetto-cli serve --readonly` against a fresh nested `assetsDir` fixture (including unreferenced `assets/private.svg`) with `NODETTO_SERVE_TRUST_DIR` set to (i) a non-existent path, (ii) an empty directory, and (iii) a read-only (`0500`) unwritable directory, asserting BOTH CLIs start cleanly, create **ZERO files or directories** in `NODETTO_SERVE_TRUST_DIR`, serve `GET /` and referenced SPA assets (`200`), return `404` for `/assets/private.svg`, and return `403` on mutating routes (`PUT /api/file`, `POST /api/attachments`, `POST /api/autosave-path`), while `--readonly` with `NODETTO_SERVE_TRUST_DIR` inside `workspaceRoot` still fails closed exit `2` with zero writes; and (d) when `apps/desktop/dist/index.html` exists, verify a temp copy of the actual built SPA with a fresh `NODETTO_SERVE_TRUST_DIR` loads its real referenced Vite bundle assets with `200` while rejecting unreferenced `assets/private.svg` with `404` before and after restart.
     - `.jsonl` read/write/list (including consecutive and overlapping `GET /api/files?dir=` root listings returning identical sorted entries), binary read (`GET /api/file-bytes`), recent list (`GET/POST/DELETE /api/recent`).
     - Attachment `POST /api/attachments` & `GET /api/attachments`, identical-content collision (`200`), differing-content collision (`409`), and sibling-document-directory symlink escape rejection (`403`).
     - Path traversal (`../`), symlink escape, dangling leaf symlink (`403`), bad `Host` (`evil.example:<port>` -> `403`), cross-origin `Origin` (`http://evil.example:<port>` -> `403`), missing/wrong token (`403`).
     - Punctuation-bearing `--token local+demo%20` across `#token=` startup banner URL, `X-Nodetto-Token` header, and SSE `?token=` query.
     - `--readonly` enforcement: `PUT /api/file`, `POST /api/attachments`, `POST /api/autosave-path` return `403` while `GET` + `/api/events` + `/api/watch` + `/api/recent` succeed.
     - Autosave `If-None-Match: *` create-only collision returns `409` preserving competing file bytes; free-path create-only succeeds (`200`); subsequent replacement without `If-None-Match` succeeds (`200`).
     - Confined watch behavior: `POST /api/watch` on a symlink/escaped parent returns `403` with zero out-of-bound SSE notifications; genuine in-workspace file deletion emits `file-changed`; two-tab independent watches (`clientId` A on `a.jsonl`, B on `b.jsonl`), closing Tab B does not break Tab A, two tabs on `a.jsonl` where Tab B's `PUT` suppresses B's echo while notifying A and a different-digest external edit notifies both.
     - Live SSE reconnect test: disconnect only Tab A's SSE stream, edit `a.jsonl` during disconnect gap, reconnect Tab A + `POST /api/watch` + verify gap reconciliation reads updated content, then perform another edit AFTER reconnect and assert Tab A receives `file-changed` while Tab B is unaffected.
     - Clean `SIGINT`/`SIGTERM` shutdown on Unix (exit code `0`, no hung child process).
2. `docs/serve-mode.md`: document CLI flags, browser workflow, workspace file picker, live reload with `nodetto-cli` / AI agents, security model (loopback default, `--host` + `--token`, `--readonly`, kernel workspace/attachment confinement), and asset discovery.
3. `docs/formal.md`: add all 23 `Nodetto.Serve` theorems (all `proved`), `B9` bridging assumption, and `what is not proved` host-adapter confinement notes while preserving all existing baseline rows and the 3 `Nmesh`/`Overlap` open statements verbatim.
4. `README.md`: add `nodetto-cli serve` to Features and Command line sections with a link to `docs/serve-mode.md`.

## Pitfalls & Invariants

- Always clean up spawned server child processes in `finally` blocks (send `SIGTERM`, wait for exit, remove temp dirs).
- Never use fixed port `4747` in tests — always pass `--port 0` and parse the bound URL from the stdout banner.
- Never place any `*.test.ts` file under `target/` or `tmp/`.

## Verification

- `mkdir -p tmp/serve-s1013/serve-13-e2e-parity-docs`
- `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/serve-cli cargo build --locked --release -p nodetto-cli > tmp/serve-s1013/serve-13-e2e-parity-docs/build-locked.log 2>&1`
- `NODETTO_CLI_TEST_BINARY=$(pwd)/target/serve-cli/release/nodetto-cli bun test apps/cli/src/serve-e2e.test.ts > tmp/serve-s1013/serve-13-e2e-parity-docs/e2e.log 2>&1`
- `MISE_AUTO_INSTALL=false formal/scripts/audit > tmp/serve-s1013/serve-13-e2e-parity-docs/audit.log 2>&1`
- `bunx biome check apps/cli/src/serve-e2e.test.ts > tmp/serve-s1013/serve-13-e2e-parity-docs/biome.log 2>&1`

## Acceptance Criteria & Progress Log

- Locked native release build, live E2E parity suite (both Bun and native Rust via `NODETTO_CLI_TEST_BINARY`), full `formal/scripts/audit` (verifying all 23 `Nodetto.Serve` theorems, standard axioms, fresh vectors, and `docs/formal.md` reconciliation while preserving baseline `Nmesh`/`Overlap` open rows), and biome check all exit 0; `serve-e2e.test.ts` also passes when `NODETTO_CLI_TEST_BINARY` is unset; all 3 doc deliverables (`docs/serve-mode.md`, `docs/formal.md`, `README.md`) exist and match §11.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-13-e2e-parity-docs.md`.
