# serve-04b-bun-watch

- Wave 3, `dependsOn: ["serve-03-bun-policy-args"]`.
- Design source: `design-docs/specs/design-serve-mode.md` (§5.2 `/api/watch` & `/api/events`, §6, §8.1, §10, §11).
- Owned `writePaths`: `apps/cli/src/serve-watch.ts`, `apps/cli/src/serve-watch.test.ts`, `impl-plans/progress/serve-04b-bun-watch.md`, `tmp/serve-s1013/serve-04b-bun-watch`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Implement per-client (`clientId`) file watching, ref-counted parent-directory OS watchers with 100ms event coalescing, per-subscription SHA-256 digest-aware self-write suppression using `serve-policy.ts`, and per-client SSE fan-out with disconnect cleanup in `serve-watch.ts`, verified by `serve-watch.test.ts`.
Non-goals: do not touch `serve-fs.ts`, `serve-server.ts`, or Rust files; read file bytes exclusively through an injected `readWatchedFileBytes(relPath: string): Uint8Array | null` callback (wired to `serve-fs.ts` in `serve-07`) so `serve-watch.ts` never performs unconfined pathname reads.

## Exact File-Level Changes

1. `apps/cli/src/serve-watch.ts`:
   - Export `isValidClientId(raw: string): boolean` (printable ASCII token characters, `1..=64` UTF-8 bytes) and `DEFAULT_CLIENT_ID = "default"`.
   - Export `SseSink = { send(chunk: string): void; close(): void }`.
   - Export `ServeWatchManager` and `createServeWatchManager(options: { workspaceRoot: string; readWatchedFileBytes: (relPath: string) => Uint8Array | null; nowMs?: () => number; coalesceMs?: number; keepaliveMs?: number; watchDirFactory?: ... })`:
     - Maintains `subscriptions: Map<string, { state: WatchState; streams: Set<SseSink>; hadStream: boolean }>` and `dirWatchers: Map<string, { refCount: number; watcher: FSWatcher }>`.
     - `setWatch(clientId: string, relPath: string): string`: normalize via `normalizeRelPath(relPath, false)`, update ONLY `clientId`'s `WatchState` via `watchSet`, increment/decrement parent-directory watcher ref counts (closing OS watcher when `refCount === 0`).
     - `clearWatch(clientId: string): void`: call `watchClear` on `clientId` ONLY, decrement parent-directory watcher ref count, prune empty subscription entry if no active streams.
     - `recordSelfWriteBytes(clientId: string, relPath: string, bytes: Uint8Array): void`: compute SHA-256 hex digest (`crypto.createHash("sha256")`) and call `recordSelfWrite` ONLY on `clientId`'s `WatchState` (never other tabs!).
     - `attachStream(clientId: string, sink: SseSink): () => void`: register `sink`, immediately send `event: ready\ndata: {}\n\n`, start 20s `: keepalive\n\n` interval; on disconnect, remove `sink` and if `streams.size === 0 && hadStream`, clear `clientId`'s watch and release unused OS watchers.
     - On coalesced OS watcher event (100ms debounce per `(parentDir, filename)`): ignore dot-prefixed temp files; read current bytes via `readWatchedFileBytes(relPath)` (empty string digest when missing/unreadable so deletions still notify), then evaluate `onFsEvent(sub.state, segs, digest, nowMs)` independently for EVERY subscription watching `relPath`, sending `event: file-changed\ndata: {"path":"<relPath>"}\n\n` to each emitting subscription's streams.
     - `close(): void`: clear all timers, close all SSE sinks and OS directory watchers.
2. `apps/cli/src/serve-watch.test.ts`: deterministic tests using injected clock (`nowMs`), fake `readWatchedFileBytes`, and injectable/real dir watcher.

## Pitfalls & Invariants

- Self-write suppression MUST apply strictly per `clientId`: when Tab A and Tab B both watch `a.jsonl` and Tab B saves, Tab B suppresses its own echo while Tab A receives `file-changed` immediately!
- A different-digest external edit right after Tab B's save (within 500ms) MUST emit to BOTH Tab A and Tab B.
- Disconnecting Tab B's SSE stream MUST release Tab B's watch without touching Tab A's watch or releasing a parent-dir OS watcher still referenced by Tab A.
- Never read watched files directly with `node:fs.readFileSync`; always call the injected `readWatchedFileBytes` callback.

## Tests (input -> expected)

- Tab A watches `a.jsonl`, Tab B watches `b.jsonl`, external edit to `a.jsonl` -> A receives `file-changed` for `a.jsonl`, B receives nothing.
- Both Tab A and Tab B watch `a.jsonl`; Tab B calls `recordSelfWriteBytes("B", "a.jsonl", bytes)` -> coalesced event with matching digest suppresses B and notifies A; subsequent event with different digest within 500ms notifies both A and B.
- Tab B SSE disconnects -> B's watch cleared, ref count decrements cleanly; closing last watcher on a directory closes its OS `FSWatcher`.
- Deleted file (`readWatchedFileBytes` returns `null`) -> emits `file-changed` (empty digest does not match non-empty self-write).

## Verification

- `mkdir -p tmp/serve-s1013/serve-04b-bun-watch`
- `bun test apps/cli/src/serve-watch.test.ts > tmp/serve-s1013/serve-04b-bun-watch/test.log 2>&1`
- `bunx biome check apps/cli/src/serve-watch.ts apps/cli/src/serve-watch.test.ts > tmp/serve-s1013/serve-04b-bun-watch/biome.log 2>&1`

## Acceptance Criteria & Progress Log

- All unit tests in `serve-watch.test.ts` and biome check exit 0 with zero leaked timers or watchers.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-04b-bun-watch.md`.
