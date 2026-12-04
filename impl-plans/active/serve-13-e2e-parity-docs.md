# serve-13-e2e-parity-docs

- Wave 6, `dependsOn: ["serve-02-formal-proofs", "serve-07-bun-server-wiring", "serve-08-native-server-wiring", "serve-12-desktop-app-wiring"]`.
- Design source: `design-docs/specs/design-serve-mode.md` (§11 Verification and documentation) and `design-docs/specs/design-formal-verification.md` (§3 B9, §6.10, §7).
- Owned `writePaths`: `apps/cli/src/serve-e2e.test.ts`, `docs/serve-mode.md`, `docs/formal.md`, `README.md`, `impl-plans/progress/serve-13-e2e-parity-docs.md`, `tmp/serve-s1013/serve-13-e2e-parity-docs`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Implement the live HTTP end-to-end and Bun/native Rust CLI parity suite (`apps/cli/src/serve-e2e.test.ts`) covering every requirement in design §11, and write the user and formal-verification documentation (`docs/serve-mode.md`, `docs/formal.md`, `README.md`).
Non-goals: do not modify implementation source code unless blocked (report blocker instead), do not touch pre-existing `Nmesh`/`Overlap` open rows in `docs/formal.md`, and do not run workspace-wide `bun run typecheck` or `mise run verify` inside this plan (reserved for final integration).

## Exact File-Level Changes

1. `apps/cli/src/serve-e2e.test.ts` (imitate `apps/cli/src/mcp-stdio.test.ts` lines 13-28 for spawning Bun CLI and optional native Rust binary):
   - Always run the full live HTTP E2E suite against Bun CLI (`source`: `bun apps/cli/src/main.ts serve ...`), and ALSO run it against the compiled native Rust binary (`compiled`) whenever `process.env.NODETTO_CLI_TEST_BINARY` is set (failing fast if `NODETTO_CLI_TEST_BINARY` is set to a non-existent path, while succeeding with Bun CLI only when unset so plain `bun test`, `mise run test`, and `mise run verify` stay green!).
   - Place `--assets-dir` in a **sibling temporary directory outside the workspace root** containing `index.html` and `assets/app.js`.
   - Test every required live scenario on BOTH CLIs:
     - SPA `GET /`, `HEAD /`, `GET /assets/app.js` succeed from sibling `--assets-dir` with required security headers and zero `Access-Control-Allow-*` headers; attempts to read `--assets-dir` via `/api/file` or escape `--assets-dir` into workspace via `GET` return `400`/`403`.
     - `.jsonl` read/write/list (including consecutive and overlapping `GET /api/files?dir=` root listings returning identical sorted entries), binary read (`GET /api/file-bytes`), recent list (`GET/POST/DELETE /api/recent`).
     - Attachment `POST /api/attachments` & `GET /api/attachments`, identical-content collision (`200`), differing-content collision (`409`), and sibling-document-directory symlink escape rejection (`403`).
     - Path traversal (`../`), symlink escape, dangling leaf symlink (`403`), bad `Host` (`evil.example:<port>` -> `403`), cross-origin `Origin` (`http://evil.example:<port>` -> `403`), missing/wrong token (`403`).
     - Punctuation-bearing `--token local+demo%20` across `#token=` startup banner URL, `X-Nodetto-Token` header, and SSE `?token=` query.
     - `--readonly` enforcement: `PUT /api/file`, `POST /api/attachments`, `POST /api/autosave-path` return `403` while `GET` + `/api/events` + `/api/watch` + `/api/recent` succeed.
     - Autosave `If-None-Match: *` create-only collision returns `409` preserving competing file bytes; free-path create-only succeeds (`200`); subsequent replacement without `If-None-Match` succeeds (`200`).
     - Two-tab independent watches (`clientId` A on `a.jsonl`, B on `b.jsonl`), closing Tab B does not break Tab A, two tabs on `a.jsonl` where Tab B's `PUT` suppresses B's echo while notifying A and a different-digest external edit notifies both.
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
- `formal/scripts/audit > tmp/serve-s1013/serve-13-e2e-parity-docs/audit.log 2>&1`
- `bunx biome check apps/cli/src/serve-e2e.test.ts > tmp/serve-s1013/serve-13-e2e-parity-docs/biome.log 2>&1`

## Acceptance Criteria & Progress Log

- Locked native release build, live E2E parity suite (both Bun and native Rust via `NODETTO_CLI_TEST_BINARY`), full `formal/scripts/audit` (verifying all 23 `Nodetto.Serve` theorems, standard axioms, fresh vectors, and `docs/formal.md` reconciliation while preserving baseline `Nmesh`/`Overlap` open rows), and biome check all exit 0; `serve-e2e.test.ts` also passes when `NODETTO_CLI_TEST_BINARY` is unset; all 3 doc deliverables (`docs/serve-mode.md`, `docs/formal.md`, `README.md`) exist and match §11.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-13-e2e-parity-docs.md`.
