# serve-04b-bun-watch

- Wave 2, `dependsOn: ["serve-03-bun-policy-args"]`.
- Design source: `design-docs/specs/design-serve-mode.md` (§5.2 `/api/watch` & `/api/events`, §6, §8.1, §10, §11).
- Owned `writePaths`: `apps/cli/src/serve-watch.ts`, `apps/cli/src/serve-watch.test.ts`, `impl-plans/progress/serve-04b-bun-watch.md`, `tmp/serve-s1013/serve-04b-bun-watch`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Implement confined per-client (`clientId`) file watching as a **confined descriptor-bound change detector** (zero pathname `node:fs.watch` registration), polling active watched paths every 100ms via injected `probeWatchedFile` (plus immediate dispatch on local `PUT /api/file`), handling 4-way `present`/`deleted`/`leafDenied`/`parentDenied` results (scoping `leafDenied` strictly to its affected path while preserving sibling tabs in the same valid parent directory, and reserving parent-wide teardown for `parentDenied`), per-subscription SHA-256 digest-aware self-write suppression using `serve-policy.ts`, and per-client SSE fan-out with disconnect cleanup in `serve-watch.ts`, verified by `serve-watch.test.ts`.
Non-goals: do not touch `serve-fs.ts`, `serve-server.ts`, or Rust files; resolve watch targets and probe file bytes exclusively through injected confined callbacks (`resolveWatchTarget`, `probeWatchedFile`, wired to `serve-fs.ts` in `serve-07`) so `serve-watch.ts` NEVER registers a pathname OS watcher or performs unconfined pathname reads.

## Exact File-Level Changes

1. `apps/cli/src/serve-watch.ts`:
   - Export `isValidClientId(raw: string): boolean` (printable ASCII token characters, `1..=64` UTF-8 bytes), `DEFAULT_CLIENT_ID = "default"`, `SseSink = { send(chunk: string): void; close(): void }`, `WatchDirIdentity`, `WatchProbeResult = { readonly kind: "present"; readonly bytes: Uint8Array } | { readonly kind: "deleted" } | { readonly kind: "leafDenied" } | { readonly kind: "parentDenied" }`, and `ResolvedWatchTarget = { readonly relPath: string; readonly parentRel: string; readonly dirId: WatchDirIdentity; readonly initialProbe: { readonly kind: "present"; readonly bytes: Uint8Array } | { readonly kind: "deleted" } }`.
   - Export `ServeWatchManager` and `createServeWatchManager(options: { resolveWatchTarget: (relPath: string) => ResolvedWatchTarget; probeWatchedFile: (relPath: string, expectedParentDirId: WatchDirIdentity) => WatchProbeResult; nowMs?: () => number; pollIntervalMs?: number; keepaliveMs?: number })`:
     - Maintains `subscriptions: Map<string, { state: WatchState; watchedKey: string | null; parentKey: string | null; streams: Set<SseSink>; hadStream: boolean }>` and `watchedTargets: Map<string, { relPath: string; parentRel: string; parentKey: string; dirId: WatchDirIdentity; lastDigest: string | null; refCount: number }>`.
     - `setWatch(clientId: string, relPath: string): string`:
       1. Calls `resolveWatchTarget(relPath)` (throws `400`/`403`/`404` on invalid path, symlink/escape/nested-assets, or missing parent; NEVER registers a pathname OS watcher!).
       2. Registers/increments the shared `(parentRel, dirId, relPath)` observation entry initialized with `initialProbe` digest (`sha256(bytes)` or `null` for `deleted`), updates ONLY `clientId`'s `WatchState` via `watchSet`, decrements any previous target's ref count, and starts the single 100ms poll timer if active targets > 0.
     - `clearWatch(clientId: string): void`: call `watchClear` on `clientId` ONLY, decrement ref count on its target (removing entry and stopping the poll timer when no watched targets remain), prune empty subscription entry if no active streams.
     - `recordSelfWriteBytes(clientId: string, relPath: string, bytes: Uint8Array): void`: compute SHA-256 hex digest (`crypto.createHash("sha256")`), call `recordSelfWrite` ONLY on `clientId`'s `WatchState` (never other tabs!), and immediately run a confined probe/dispatch pass for `relPath` so writer suppression runs immediately inside the 500ms window and sibling tabs receive `file-changed` with zero poll delay.
     - `attachStream(clientId: string, sink: SseSink): () => void`: register `sink`, immediately send `event: ready\ndata: {}\n\n`, start 20s `: keepalive\n\n` interval; on disconnect, remove `sink` and if `streams.size === 0 && hadStream`, clear `clientId`'s watch and stop polling if no targets remain.
     - `pollOnce()` (invoked by the 100ms timer and directly testable): for each active watched target, call `probeWatchedFile(target.relPath, target.dirId)`:
       - On `kind === "parentDenied"`: emit **ZERO** SSE events; perform **parent-wide teardown**, clearing `watched` (`watchClear`) on ALL subscriptions with `sub.parentKey === target.parentKey` and deleting all watched targets in that parent group!
       - On `kind === "leafDenied"`: emit **ZERO** SSE events for `target.relPath`; scope teardown **ONLY to subscriptions watching `target.relPath`** (`watchClear` and delete ONLY `target`), preserving unrelated sibling subscriptions (e.g. `b.jsonl`) sharing the same verified parent directory!
       - On `kind === "deleted"`: if `target.lastDigest !== null`, set `target.lastDigest = null` and evaluate `onFsEvent(sub.state, segs, "", nowMs)` independently for subscriptions watching `target.relPath` so genuine in-workspace deletion emits `file-changed`.
       - On `kind === "present"`: compute SHA-256 hex digest of `bytes`; if `digest !== target.lastDigest`, set `target.lastDigest = digest` and evaluate `onFsEvent(sub.state, segs, digest, nowMs)` independently for each subscription watching `target.relPath`, sending `event: file-changed\ndata: {"path":"<relPath>"}\n\n` to each emitting subscription's streams.
     - `close(): void`: clear all timers and close all SSE sinks cleanly.
2. `apps/cli/src/serve-watch.test.ts`: deterministic tests using injected clock (`nowMs`), fake/real confined probes, and real-filesystem transient swap & shared-parent leaf isolation regressions.

## Pitfalls & Invariants

- Self-write suppression MUST apply strictly per `clientId`: when Tab A and Tab B both watch `a.jsonl` and Tab B saves, Tab B suppresses its own echo while Tab A receives `file-changed` immediately!
- A different-digest external edit right after Tab B's save (within 500ms) MUST emit to BOTH Tab A and Tab B.
- Disconnecting Tab B's SSE stream MUST release Tab B's watch without touching Tab A's watch or releasing a shared watched target entry still referenced by Tab A.
- NEVER call `node:fs.watch` or `node:fs.readFileSync`; all registration and change detection flows strictly through `resolveWatchTarget` and `probeWatchedFile`.
- NEVER conflate `leafDenied`, `parentDenied`, and `deleted`: `leafDenied` clears ONLY its affected path while keeping sibling tabs in the same parent alive; `parentDenied` clears the entire parent group with zero SSE events; `deleted` emits `file-changed` on `present -> deleted` transition.

## Tests (input -> expected)

- Tab A watches `a.jsonl`, Tab B watches `b.jsonl`, external edit to `a.jsonl` -> A receives `file-changed` for `a.jsonl`, B receives nothing.
- Both Tab A and Tab B watch `a.jsonl`; Tab B calls `recordSelfWriteBytes("B", "a.jsonl", bytes)` -> immediate dispatch suppresses B and notifies A; subsequent external edit with different digest within 500ms notifies both A and B.
- Tab B SSE disconnects -> B's watch cleared, ref count decrements cleanly; clearing the last watch stops the poll timer cleanly.
- Genuine in-workspace deletion (`probeWatchedFile` transitions to `{ kind: "deleted" }`) -> emits `file-changed` once (empty digest does not match non-empty self-write).
- Escaped/symlink parent (`resolveWatchTarget` throws `403`) -> denied with zero active watch and zero foreign events.
- Transient registration swap (parent transiently swapped to an outside directory and restored) -> zero foreign watcher registered, editing the outside directory emits zero SSE events, while real workspace edits and deletions continue to notify (or `parentDenied` tears down if observed during swap); intervening parent replacement between validation and leaf open (`probeWatchedFile` returns `{ kind: "parentDenied" }`) -> zero replacement bytes or false deletion emitted and parent-wide teardown runs.
- **Shared-parent two-tab leaf isolation (symlink AND leaf `EACCES` variants)**: Tab A watches `dir/a.jsonl` and Tab B watches `dir/b.jsonl` in the same verified directory; when `dir/a.jsonl` fails with `{ kind: "leafDenied" }` (covering both symlink leaf and unreadable `EACCES` leaf under a still-valid parent) -> Tab A receives zero SSE events and is cleared, while editing `dir/b.jsonl` STILL delivers `file-changed` to Tab B! Then when parent revalidation fails (`{ kind: "parentDenied" }`) -> parent-wide teardown clears Tab B with zero out-of-bound SSE events.

## Verification

- `mkdir -p tmp/serve-s1013/serve-04b-bun-watch`
- `bun test apps/cli/src/serve-watch.test.ts > tmp/serve-s1013/serve-04b-bun-watch/test.log 2>&1`
- `bunx biome check apps/cli/src/serve-watch.ts apps/cli/src/serve-watch.test.ts > tmp/serve-s1013/serve-04b-bun-watch/biome.log 2>&1`

## Acceptance Criteria & Progress Log

- All unit tests in `serve-watch.test.ts` and biome check exit 0 with zero leaked timers or watchers.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-04b-bun-watch.md`.
