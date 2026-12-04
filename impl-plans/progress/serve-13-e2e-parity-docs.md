# Progress: serve-13-e2e-parity-docs

Status: completed

## Owned Files (Pre / Post `git hash-object`)

| File | Pre-change | Post-change |
| --- | --- | --- |
| `apps/cli/src/serve-e2e.test.ts` | (absent) | `0017d1a0a745f28f52eb100c43532b19b526cdb3` |
| `docs/serve-mode.md` | (absent) | `4624e35cb10ccd98ef82a771a582c26a2f88a36a` |
| `docs/formal.md` | `3782943800d9faef5382a05208b66c015ee8ec99` | `c747d6d73fe33853852bd9d83f86140f8a99caa1` |
| `README.md` | `db54c896fdcdf5619d16439077dbc8aff0d3eac8` | `70e2491790e3af7307a6e3ff6fb80c806cdf6342` |

## Verification Results

| Command | Exit Code | Log Path |
| --- | --- | --- |
| `NODETTO_CLI_TEST_BINARY=/Users/taco/gits/tacogips/nodetto-app-serve/target/serve-cli/release/nodetto-cli bun test apps/cli/src/serve-e2e.test.ts` | `0` (8 pass, 0 fail, 359 expect() calls) | `tmp/serve-s1013/serve-13-e2e-parity-docs/e2e.log` |
| `env -u NODETTO_CLI_TEST_BINARY bun test apps/cli/src/serve-e2e.test.ts` | `0` (4 pass, 0 fail, 179 expect() calls) | `tmp/serve-s1013/serve-13-e2e-parity-docs/e2e-bun-only.log` |
| `MISE_AUTO_INSTALL=false formal/scripts/audit` | `0` (`audit: ok`, all 23 `Nodetto.Serve` theorems + vectors verified, 3 baseline open rows preserved) | `tmp/serve-s1013/serve-13-e2e-parity-docs/audit.log` |
| `bunx biome check apps/cli/src/serve-e2e.test.ts` | `0` | `tmp/serve-s1013/serve-13-e2e-parity-docs/biome.log` |

## Notes

- All changes are strictly within the owned files (`apps/cli/src/serve-e2e.test.ts`, `docs/serve-mode.md`, `docs/formal.md`, `README.md`, `impl-plans/progress/serve-13-e2e-parity-docs.md`).
- Pre-built native binary at `target/serve-cli/release/nodetto-cli` was exercised alongside the Bun CLI (`source` + `compiled`).
- Real built SPA check in `serve-e2e.test.ts` runs automatically when `apps/desktop/dist/index.html` is present and skips cleanly when absent.
- Observation: in `apps/cli/src/serve-server.ts`, `startServeServer()` prints the startup banner before `runServeCommand()` registers `process.on("SIGINT", shutdown)`, so sending `SIGINT` immediately upon reading stdout before the server handles a request can hit Bun's default exit code `130`; confirming readiness with `GET /api/bootstrap` before sending `SIGINT` verifies clean exit code `0` on both CLIs.
