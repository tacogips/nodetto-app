# serve-11-desktop-serve-backend

- Wave 1, `dependsOn: []` (continuation from `e9e3f23`; `serve-09-desktop-session-hook` is already committed on HEAD).
- Design source: `design-docs/specs/design-serve-mode.md` (§5.2, §6, §7.1, §7.2, §10, §11).
- Owned `writePaths`: `apps/desktop/src/file/serve-backend.ts`, `apps/desktop/src/file/serve-backend.test.ts`, `impl-plans/progress/serve-11-desktop-serve-backend.md`, `tmp/serve-s1013/serve-11-desktop-serve-backend`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Implement the browser serve-mode detection (`detectServeMode`), token fragment parsing/scrubbing, `createServeFileBackend` (implementing `FileBackend`), and `createServeLaunchBackend` (implementing `LaunchBackend`), with unit tests covering punctuation token round-trips, `If-None-Match: *` create-only propagation, per-tab `clientId`, and `watchGeneration`-guarded SSE reconnect restoration + gap reconciliation.
Non-goals: do not edit `main.tsx`, `App.tsx`, `WorkspaceFileDialog.tsx`, `backend.ts`, or `session.ts`.

## Exact File-Level Changes

1. `apps/desktop/src/file/serve-backend.ts` (imitate `apps/desktop/src/file/backend.ts` & `apps/desktop/src/file/launch.ts`):
   - Export types:
     - `ServeBootstrap = { readonly mode: "serve"; readonly protocolVersion: 1; readonly workspaceName: string; readonly initialFile: string | null; readonly readonly: boolean; readonly token: string | null; readonly tokenRequired: boolean }`
     - `ServePickerController = { pickOpenPath(): Promise<string | null>; pickSavePath(defaultName?: string): Promise<string | null> }`
     - `ServeModeDetection = { readonly active: true; readonly bootstrap: ServeBootstrap; readonly token: string | null; readonly hashToken: string | null } | { readonly active: false }`
   - Export `extractHashToken(hash: string): { token: string | null; cleanedHash: string }`: strip leading `#`, split on `&`, find `token=<val>`, apply `decodeURIComponent` ONCE (NEVER `URLSearchParams`, which corrupts `+` into space!), remove the `token=` pair from remaining fragment.
   - Export `detectServeMode(options?: { fetchImpl?: typeof fetch; location?: Pick<Location, "hash" | "pathname" | "search">; history?: Pick<History, "replaceState"> }): Promise<ServeModeDetection>`: extract + scrub hash token via `replaceState` before issuing `GET /api/bootstrap` (with `X-Nodetto-Token` if extracted); return `{ active: true, ... }` only on HTTP 200 with `{ mode: "serve", protocolVersion: 1 }`; otherwise `{ active: false }`.
   - Export `createServeFileBackend(options: { readonly token: string | null; readonly readonly: boolean; readonly picker: ServePickerController; readonly clientId?: string; readonly fetchImpl?: typeof fetch; readonly eventSourceFactory?: (url: string) => EventSource }): FileBackend & { readonly clientId: string; listWorkspaceFiles(dir: string): Promise<WorkspaceListing>; dispose(): void }`:
     - Generate printable-ASCII `clientId` (`1..=64` chars) if omitted; send `X-Nodetto-Token` (when present) on all API requests and `X-Nodetto-Client: <clientId>` on `PUT /api/file`, `POST /api/watch`, `DELETE /api/watch`.
     - Omit `autosavePath` (`undefined`) when `readonly === true`; otherwise `POST /api/autosave-path`.
     - `writeDocument(path, contents, opts?)`: reject immediately if `readonly`; send `If-None-Match: *` ONLY when `opts?.createOnly === true`. Never track create-only paths in a client-side `Set`.
     - `readDocument` / `readDocumentBytes`: on HTTP 404 reject with `new Error(\`file not found: ${path}\`)` (matching `session-paths.ts:isMissingFile`).
     - `watch(path)` / `unwatch()`: update `activeWatchPath`, clear `registeredWatchGen`, and increment monotonic `watchGeneration`, enqueueing `POST /api/watch` or `DELETE /api/watch` onto a single FIFO promise queue. When `POST /api/watch` resolves AND `gen === watchGeneration && activeWatchPath === path`, set `registeredWatchGen = gen` and run `maybeEmitInitialReconciliation(path, gen)`: if `streamReady === true && reconciledWatchGen !== gen`, set `reconciledWatchGen = gen` and emit a single synthetic `path` invalidation to `onFileChanged` listeners so any external edit between `DocumentSession`'s initial `GET /api/file` and `POST /api/watch` reconciles immediately without a second edit!
     - `onFileChanged(listener)`: ref-counted `EventSource` at `/api/events?token=${encodeURIComponent(token)}&client=${encodeURIComponent(clientId)}` (omitting `token=` if null). On initial `event: ready`, set `hasConnectedOnce = true`, `streamReady = true`, and run `maybeEmitInitialReconciliation(activeWatchPath, watchGeneration)` if `activeWatchPath !== null && registeredWatchGen === watchGeneration` (handling `watch()` completing BEFORE first `event: ready`, while `watch()` handles first `event: ready` arriving BEFORE `watch()`!). On `EventSource` error/close or last-subscriber unsubscribe, set `streamReady = false`. On subsequent `event: ready` (reconnect): set `streamReady = true`, snapshot `(path = activeWatchPath, gen = watchGeneration)`; if `path !== null`, enqueue a serialized restore step that verifies `gen === watchGeneration && activeWatchPath === path` BEFORE `POST /api/watch` and, if still current AFTER `POST /api/watch` resolves, sets `registeredWatchGen = gen`, `reconciledWatchGen = gen`, and emits synthetic `path` to listeners (triggering `DocumentSession` gap reconciliation!). Close `EventSource` when last listener unsubscribes.
   - Export `createServeLaunchBackend(initialFile: string | null, search = ""): LaunchBackend`: parse optional `?file=&page=&pageNumber=` override, queue once, drain in `takeRequests()`, no-op `onOpenRequested`.
2. `apps/desktop/src/file/serve-backend.test.ts`: comprehensive unit tests with fake `fetch` and fake `EventSource`.

## Pitfalls & Invariants

- Never use `URLSearchParams` to parse `#token=` (it turns `+` into space). Use exact split + single `decodeURIComponent`.
- Always encode SSE query params with `encodeURIComponent` (`local+demo%20&a=b` -> exact round-trip).
- Delayed `POST /api/watch`, first `event: ready`, or reconnect `ready` MUST NOT emit a stale invalidation or restore a path after `unwatch()` or `watch(otherPath)` incremented `watchGeneration`.

## Tests (input -> expected)

- `#token=local%2Bdemo%2520%26a%3Db` -> decoded to `local+demo%20&a=b`, scrubbed via `replaceState`, encoded symmetrically in `/api/events?token=...&client=...`.
- `writeDocument("a.jsonl", text, { createOnly: true })` -> sends `If-None-Match: *` and `X-Nodetto-Client`; `writeDocument("a.jsonl", text)` -> omits `If-None-Match`.
- `readonly: true` -> `backend.autosavePath === undefined`; `writeDocument` and `storeAttachment` reject without calling `fetch`.
- **Initial Open-to-watch observation-gap reconciliation (both orderings + stale suppression)**: drive `DocumentSession.open("a.jsonl")` with injected `fetch` returning version A on initial `GET /api/file` and version B by the time `POST /api/watch` runs (with no further external edits afterward); assert BOTH when first `event: ready` arrives BEFORE `watch("a.jsonl")` AND when `watch("a.jsonl")` resolves BEFORE first `event: ready`, a single synthetic invalidation fires so `DocumentSession` reconciles to version B without a second edit (and unchanged version A remains a silent no-op); assert that calling `unwatch()` or `watch("b.jsonl")` before `POST /api/watch` or first `event: ready` finishes suppresses any stale invalidation for `"a.jsonl"`.
- `EventSource` reconnect `ready` while watching `a.jsonl` -> sends `POST /api/watch` `{ path: "a.jsonl" }` and notifies listeners for gap reconciliation; if `unwatch()` or `watch("b.jsonl")` ran before restore finishes, `a.jsonl` is NOT restored or emitted.
- `createServeLaunchBackend("a.jsonl", "?file=b.jsonl&pageNumber=2")` -> `takeRequests()` returns `[{ path: "b.jsonl", pageNumber: 2 }]` once, then `[]`.

## Verification

- `mkdir -p tmp/serve-s1013/serve-11-desktop-serve-backend`
- `bun test apps/desktop/src/file/serve-backend.test.ts apps/desktop/src/file/session.test.ts apps/desktop/src/file/launch.test.ts > tmp/serve-s1013/serve-11-desktop-serve-backend/test.log 2>&1`
- `bunx biome check apps/desktop/src/file/serve-backend.ts apps/desktop/src/file/serve-backend.test.ts > tmp/serve-s1013/serve-11-desktop-serve-backend/biome.log 2>&1`

## Acceptance Criteria & Progress Log

- All tests in `serve-backend.test.ts` and `launch.test.ts` pass; biome check exits 0.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-11-desktop-serve-backend.md`.
