# serve-07-bun-server-wiring implementation progress

- Status: complete.
- Base commit: `5676e6452e9d294b214382fcae5c3f5d12d8eb20` (`feat/serve-mode`).
- Implemented the Bun HTTP/SSE server in `apps/cli/src/serve-server.ts` (`startServeServer`, `runServeCommand`) composing `serve-args.ts`, `serve-policy.ts`, `serve-fs.ts`, and `serve-watch.ts` with `idleTimeout: 0`, immediate `policy.boundPort` update on `--port 0`, §3.4 stdout startup banner, pre-sandbox `--open` browser launch, `activateProcessSandbox()`, strict RFC 3986 single percent-decoding for query parameters (preserving `+`), §4.2 `authorizeRequest` enforcement, §4.3 security headers on every response, all §5.1/§5.2 routes, per-client SSE watch/self-write suppression, and clean `SIGINT`/`SIGTERM` shutdown.
- Wired `serve` into `apps/cli/src/main.ts` (intercepting `serve` when not `--help`/`-h`), `apps/cli/src/commands.ts` (refusing `serve` in `runCli`/MCP with exit 2), and `apps/cli/src/help.ts` (`OVERVIEW` and `COMMAND_HELP.serve`).
- Added live HTTP/SSE integration tests in `apps/cli/src/serve-server.test.ts`.

## Git Object Digests

- Pre-edit:
  - `impl-plans/active/serve-07-bun-server-wiring.md`: `424f6822b2edd3a0bc63396b6afe42b45520a8ef`
  - `apps/cli/src/serve-server.ts`: absent
  - `apps/cli/src/serve-server.test.ts`: absent
  - `apps/cli/src/main.ts`: `1da6b46840bb27bdff50117ae0391c1b80bbfda6`
  - `apps/cli/src/commands.ts`: `6248217d0e81de2a5ba2572bc0f46ea5259b8a5b`
  - `apps/cli/src/help.ts`: `10c1528da231ae3fc2b424311c373a5b653bb14a`
- Post-edit:
  - `apps/cli/src/serve-server.ts`: `1979c25588d6dd8f5702a7d7906eb6e33849357a`
  - `apps/cli/src/serve-server.test.ts`: `cc3c8838273043f868c3a63213e3d2be4256367e`
  - `apps/cli/src/main.ts`: `836629e10dcf1a5fb85e3163372ae49127512ff9`
  - `apps/cli/src/commands.ts`: `f95186e9d236cc03717a040320b1d9053b744345`
  - `apps/cli/src/help.ts`: `116020edc3c513bb28a78817f4ed129c33670820`

## Verification

- `bun test apps/cli/src/serve-server.test.ts apps/cli/src/mcp.test.ts apps/cli/src/mcp-stdio.test.ts apps/cli/src/commands.test.ts > tmp/serve-s1013/serve-07-bun-server-wiring/test.log 2>&1`: exit 0.
- `bun test apps/cli/src/serve-fs.test.ts apps/cli/src/serve-server.test.ts apps/cli/src/serve-watch.test.ts apps/cli/src/serve-args.test.ts apps/cli/src/serve-policy.formal.test.ts apps/cli/src/mcp.test.ts apps/cli/src/mcp-stdio.test.ts apps/cli/src/commands.test.ts`: exit 0 (63 passed, 0 failed, 1165 expect() calls).
- `bunx biome check apps/cli/src/serve-server.ts apps/cli/src/serve-server.test.ts apps/cli/src/main.ts apps/cli/src/commands.ts apps/cli/src/help.ts > tmp/serve-s1013/serve-07-bun-server-wiring/biome.log 2>&1`: exit 0.
- `bunx tsc --noEmit --skipLibCheck --strict --noUncheckedIndexedAccess --allowImportingTsExtensions --target esnext --module preserve --moduleResolution bundler --types bun apps/cli/src/serve-fs.ts apps/cli/src/serve-fs.test.ts apps/cli/src/serve-server.ts apps/cli/src/serve-server.test.ts`: exit 0.
