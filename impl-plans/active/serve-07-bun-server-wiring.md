# serve-07-bun-server-wiring

- Wave 3, `dependsOn: ["serve-04a-bun-fs", "serve-04b-bun-watch"]`.
- Design source: `design-docs/specs/design-serve-mode.md` (§3, §4, §5, §6, §8.1, §10, §11).
- Owned `writePaths`: `apps/cli/src/serve-server.ts`, `apps/cli/src/serve-server.test.ts`, `apps/cli/src/main.ts`, `apps/cli/src/commands.ts`, `apps/cli/src/help.ts`, `impl-plans/progress/serve-07-bun-server-wiring.md`, `tmp/serve-s1013/serve-07-bun-server-wiring`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Implement the Bun HTTP/SSE server (`serve-server.ts`) composing `serve-args.ts`, `serve-policy.ts`, `serve-fs.ts`, and `serve-watch.ts`, wire `nodetto-cli serve` into `main.ts`, `commands.ts`, and `help.ts` while preserving MCP tool discovery and refusing `serve` inside `runCli`/MCP with exit 2, and verify all HTTP endpoints and security headers in `serve-server.test.ts`.
Non-goals: do not edit native Rust files, `apps/desktop`, `mcp.ts`, or `mcp.test.ts`/`mcp-stdio.test.ts` (they MUST pass untouched!).

## Exact File-Level Changes

1. `apps/cli/src/serve-server.ts`:
   - Export `startServeServer(args: readonly string[], options?: { env?: NodeJS.ProcessEnv; cwd?: string; stdout?: (s: string) => void; stderr?: (s: string) => void; launchBrowserFn?: (url: string) => void })` and `runServeCommand(args: readonly string[]): Promise<number>`:
     - Parse & validate config via `parseServeArgs` + `validateServeConfig` (exit `2` on invalid args/config/missing path/missing assets).
     - Generate 32-byte random hex token (`crypto.randomBytes(32).toString("hex")`) if `--token` omitted (loopback only).
     - Pin `root_fd` and `assets_fd` via `createServeWorkspaceFs({ workspaceRoot, assetsDir, initialFile, readonly: policy.readonly, trustDir: env.NODETTO_SERVE_TRUST_DIR })` (passing `readonly: policy.readonly` so `--readonly` performs strictly zero filesystem writes during nested-asset startup while still verifying any pre-existing trust pin, and forwarding injected `options.env.NODETTO_SERVE_TRUST_DIR` for isolated tests!), bind `Bun.serve({ hostname: bindHost, port, idleTimeout: 0, fetch })`, immediately update `policy.boundPort = server.port` (handles `--port 0`!).
     - Print exact §3.4 startup stdout banner (`Nodetto serve listening on http://<formattedHost>:<actualPort>/`, `Workspace: <canonicalWorkspaceRoot>`, optional `Initial file: <initialFile>`, optional `Mode: readonly`, and non-loopback-only `Browser URL: http://<formattedHost>:<actualPort>/#token=<percentEncodedToken>`).
     - If `--open`, launch browser BEFORE calling `fs.activateProcessSandbox()` (so Linux `xdg-open` can exec before Landlock activates!).
     - Activate `fs.activateProcessSandbox()` (Linux Landlock ABI >= 2), then wire `createServeWatchManager` with `resolveWatchTarget` and `probeWatchedFile` delegating strictly to `fs` (`ServeWorkspaceFs`) so all watch registration and change detection runs strictly through pinned `root_fd`/`root_handle` with zero pathname OS watchers.
     - Every request passes `authorizeRequest(policy, token, reqMeta)` before route execution; apply exact §4.3 response headers on ALL responses (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on `/api/*` and `index.html`, `Cache-Control: no-cache` on static assets; NEVER emit `Access-Control-Allow-*` headers and do NOT add an invented CSP on HTML or `immutable` directive).
     - Implement all routes from §5.1 & §5.2: `publicStatic` (`GET`/`HEAD` static + SPA fallback), `GET /api/bootstrap`, `GET /api/files`, `GET /api/file`, `GET /api/file-bytes`, `PUT /api/file` (`X-Nodetto-Client`, `If-None-Match: *`), `POST /api/autosave-path`, `GET /api/attachments`, `POST /api/attachments`, `GET/POST/DELETE /api/recent`, `POST/DELETE /api/watch`, `GET /api/events` (SSE with `text/event-stream; charset=utf-8`).
     - Handle `SIGINT` and `SIGTERM` cleanly: stop server, close watchers/SSE streams, close pinned fds, resolve with exit code `0`.
2. `apps/cli/src/main.ts` (imitate existing `if (args[0] === "mcp" && args.length === 1)` dispatch):
   - Intercept `args[0] === "serve"` when NOT `--help`/`-h` and invoke `runServeCommand(args.slice(1))`.
3. `apps/cli/src/help.ts`:
   - Add `serve` to `OVERVIEW` and `COMMAND_HELP.serve` with all flags, defaults, security notes, exit codes, and examples.
4. `apps/cli/src/commands.ts`:
   - In `runCli`, refuse `"serve"` (when not `--help`/`-h`) with exit code `2` and stderr message stating `serve` must be run directly from a terminal (not over MCP stdio).
5. `apps/cli/src/serve-server.test.ts`: focused live HTTP tests against `startServeServer` (ephemeral `--port 0`, sibling `--assets-dir` + nested `--assets-dir` immutable snapshot & `403` protection + equal/asset-ancestor exit `2`, `--readonly` nested first-start creating zero files/dirs in an absent/empty/read-only `NODETTO_SERVE_TRUST_DIR` while still failing closed exit `2` when an existing pin mismatches tampered `assets/app.js`, Host/Origin/token/readonly, create-only `If-None-Match: *`, attachments, recent, confined `POST /api/watch` rejecting symlink/escaped parents with `403`, transient swap producing zero foreign events, genuine in-workspace deletion emitting `file-changed`, shared-parent two-tab leaf denial preserving sibling tab, post-registration parent escape emitting zero SSE events, multi-tab SSE, and graceful shutdown).

## Pitfalls & Invariants

- `Bun.serve` MUST set `idleTimeout: 0` so SSE streams do not drop after 10 seconds.
- `apps/cli/src/mcp.test.ts` and `mcp-stdio.test.ts` assert MCP tools match `Object.keys(COMMAND_HELP).filter(k => k !== "mcp")`; keeping `serve` in `COMMAND_HELP` and refusing it inside `runCli` preserves both tests untouched!
- On `--port 0`, update `policy.boundPort` BEFORE accepting/authorizing requests.
- Parse SSE `?token=` and `?client=` with single RFC 3986 percent-decoding (NEVER treating `+` as space!).

## Verification

- `mkdir -p tmp/serve-s1013/serve-07-bun-server-wiring`
- `bun test apps/cli/src/serve-server.test.ts apps/cli/src/mcp.test.ts apps/cli/src/mcp-stdio.test.ts apps/cli/src/commands.test.ts > tmp/serve-s1013/serve-07-bun-server-wiring/test.log 2>&1`
- `bunx biome check apps/cli/src/serve-server.ts apps/cli/src/serve-server.test.ts apps/cli/src/main.ts apps/cli/src/commands.ts apps/cli/src/help.ts > tmp/serve-s1013/serve-07-bun-server-wiring/biome.log 2>&1`

## Acceptance Criteria & Progress Log

- All four test suites (`serve-server`, `mcp`, `mcp-stdio`, `commands`) and biome check exit 0.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-07-bun-server-wiring.md`.
