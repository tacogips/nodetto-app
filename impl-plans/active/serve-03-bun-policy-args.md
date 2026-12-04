# serve-03-bun-policy-args

- Wave 1, `dependsOn: []` (continuation from `e9e3f23`; `serve-01-formal-model` is already committed on HEAD).
- Design source: `design-docs/specs/design-serve-mode.md` (§3, §4.1, §4.2, §6, §8.1, §10, §11) and `design-docs/specs/design-formal-verification.md` (§3 B9, §6.10, §7).
- Owned `writePaths`: `apps/cli/src/serve-policy.ts`, `apps/cli/src/serve-policy.formal.test.ts`, `apps/cli/src/serve-args.ts`, `apps/cli/src/serve-args.test.ts`, `impl-plans/progress/serve-03-bun-policy-args.md`, `tmp/serve-s1013/serve-03-bun-policy-args`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Implement the pure TypeScript serve-mode policy module (`serve-policy.ts`), verify every case in `formal/vectors/serve.json` via `serve-policy.formal.test.ts`, and implement CLI argument parsing, path/asset discovery, RFC 3986 URL token serialization, and shell-free browser launch command construction in `serve-args.ts`.
Non-goals: do not implement `serve-fs.ts`, `serve-watch.ts`, `serve-server.ts`, or wire `main.ts`/`commands.ts`/`help.ts`.

## Exact File-Level Changes

1. `apps/cli/src/serve-policy.ts` (imitate `packages/core/src/cad/enclosure.ts` pure style):
   - Export constants `MAX_REL_PATH_BYTES = 1024`, `MAX_TOKEN_BYTES = 256`, `SELF_WRITE_WINDOW_MS = 500`, and exact TypeScript mirrors of every `Nodetto.Serve.Model` type (`ServeConfigInput`, `ConfigError`, `ServePolicy`, `HostPort`, `HttpMethod`, `RouteClass`, `AuthDecision`, `RequestContext`, `SelfWrite`, `WatchState`) and function:
     - `utf8ByteLen(s: string): number` (via `Buffer.byteLength(s, "utf8")` / `TextEncoder`), `asciiLowerChar(c: string): string`, `asciiLower(s: string): string`
     - `isSafeSegmentChar`, `isValidSegment`, `isValidAttachmentSegment`, `normalizeRelPath(raw: string, allowEmpty: boolean): string[] | null`, `normalizeAttachmentPath(raw: string): string[] | null`
     - `isWithinRoot`, `isStrictDescendant`, `resolveInWorkspace(root, rawRel, allowEmpty): string[] | null`, `resolveAttachmentInWorkspace(root, docRaw, attRaw): string[] | null`
     - `canonicalHost`, `isLoopbackHost`, `isWildcardHost`, `isValidTokenChar`, `isValidToken`, `validateServeConfig`
     - `parsePort`, `parseHostPort`, `parseOrigin`, `isAllowedHost`, `isAllowedMethod`, `authorizeRequest` (using `crypto.timingSafeEqual` on equal-length UTF-8 buffers for constant-time token comparison)
     - `watchSet`, `watchClear`, `recordSelfWrite`, `onFsEvent`
2. `apps/cli/src/serve-policy.formal.test.ts` (imitate `packages/core/src/cad/enclosure.formal.test.ts`):
   - Read `formal/vectors/serve.json` and assert every vector across all 7 §7 groups (`normalizeRelPath`, `resolveInWorkspace`, `resolveAttachmentInWorkspace`, `isWithinRoot`, `validateServeConfig`, `authorizeRequest`, `onFsEvent`) matches `serve-policy.ts` identically, including escaped Unicode UTF-8 byte-cap boundary cases and punctuation tokens.
3. `apps/cli/src/serve-args.ts`:
   - `parseServeArgs(argv: readonly string[], env: NodeJS.ProcessEnv, cwd: string)` supporting `[path]`, `--host <host>`, `--port <port>` (`0..=65535`, default `4747`), `--open`/`--no-open` (default `false`), `--readonly`, `--assets-dir <dir>`, `--token <token>`, rejecting unknown flags, missing values, or extra positional args with exit code `2`.
   - Path resolution (`[path]` missing on disk -> fail fast exit `2`; file -> `workspaceRoot = dirname(resolved)`, `initialFile = basename(resolved)`; dir -> `workspaceRoot = resolved`, `initialFile = null`).
   - Asset discovery precedence (§3.2): `--assets-dir` (fail fast exit `2`, no fallback) -> `NODETTO_SERVE_ASSETS_DIR` (if set and non-empty: fail fast exit `2` if missing `index.html`, no fallback!) -> repo `apps/desktop/dist` (and install dirs `../share/nodetto/web`, `../Resources/web`, `./web`). Verify regular file `index.html` exists.
   - `buildBrowserUrl(displayHost: string, boundPort: number, token: string, discloseInBootstrap: boolean): string`: append `#token=${encodeURIComponent(token)}` (RFC 3986 percent-encoding, NEVER `+` for space) when `!discloseInBootstrap`.
   - `browserLaunchSpec(url: string, platform: NodeJS.Platform): { command: string; args: readonly string[] }`: macOS `/usr/bin/open [url]` (per §3.1), Linux `xdg-open [url]`, Windows `rundll32.exe ["url.dll,FileProtocolHandler", url]` (always `shell: false`, never `cmd /c start`). Export `launchBrowser(url, platform)` calling `Bun.spawn`/`child_process.spawn` with `shell: false`, `detached: true`, `stdio: "ignore"`.
4. `apps/cli/src/serve-args.test.ts`: unit tests covering all flag combinations, path/asset discovery, punctuation token URL serialization, and platform launcher specs.

## Pitfalls & Invariants

- Never measure path/token length with `s.length` (UTF-16 units); always use UTF-8 byte length (`1024` / `256`).
- On Windows, NEVER construct a `cmd.exe` command string; `browserLaunchSpec` MUST return `{ command: "rundll32.exe", args: ["url.dll,FileProtocolHandler", url] }`.
- Both `--assets-dir` AND non-empty `NODETTO_SERVE_ASSETS_DIR` pointing to a missing dir or dir without `index.html` must fail fast with exit `2` (never fall back silently to default search dirs).

## Tests (input -> expected)

- All vectors in `formal/vectors/serve.json` -> 100% exact match in `serve-policy.formal.test.ts`.
- `local+demo%20&a=b` in `buildBrowserUrl` -> `#token=local%2Bdemo%2520%26a%3Db`; single `decodeURIComponent` recovers exact token.
- `browserLaunchSpec("http://127.0.0.1:4747/#token=a%26b", "win32")` -> `{ command: "rundll32.exe", args: ["url.dll,FileProtocolHandler", "http://127.0.0.1:4747/#token=a%26b"] }`.
- Missing `[path]` -> exit code `2`; `--host 0.0.0.0` without `--token` -> rejected; `--port 0` -> accepted.

## Verification

- `mkdir -p tmp/serve-s1013/serve-03-bun-policy-args`
- `bun test apps/cli/src/serve-policy.formal.test.ts apps/cli/src/serve-args.test.ts > tmp/serve-s1013/serve-03-bun-policy-args/test.log 2>&1`
- `bunx biome check apps/cli/src/serve-policy.ts apps/cli/src/serve-policy.formal.test.ts apps/cli/src/serve-args.ts apps/cli/src/serve-args.test.ts > tmp/serve-s1013/serve-03-bun-policy-args/biome.log 2>&1`

## Acceptance Criteria & Progress Log

- Both test files and biome check exit 0 with zero skipped vectors.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-03-bun-policy-args.md`.
